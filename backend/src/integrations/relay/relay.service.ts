import { Injectable } from '@nestjs/common';
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  parseAbi,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { fromUnits, significant, toUnits } from '../amounts.js';
import { chainNamed, type Token } from '../altana/altana-network.js';
import { AltanaWallets } from '../altana/altana.service.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { Wallets } from '../wallet/wallet.client.js';
import { RelayApi, feesOf, type RelayQuote } from './relay.api.js';
import {
  DEFAULT_SLIPPAGE_BPS,
  DEPOSIT_ERC20,
  MAX_SLIPPAGE_BPS,
  RELAY_APPROVAL_PROXY,
  RELAY_ASSETS,
  RELAY_DEPOSITORY,
  TRANSFER_AND_MULTICALL,
  RELAY_DESTINATIONS,
  type AddressKind,
  type RelayAsset,
  type RelayDestination,
} from './relay-network.js';
import { swapCalls } from './relay-swap.service.js';
import {
  RelayWallets,
  amount,
  type RelayWallet,
  type WalletCall,
  type WalletKind,
} from './relay-wallet.js';

/** A bridge as the agent asks for it. */
export type RelayBridgeInput = {
  /** The wallet's network it leaves from. */
  from: string;
  /** The chain it arrives on. */
  to: string;
  asset: string;
  amount: string;
  /** What arrives: the same coin unless the other chain lacks it. */
  receive?: string;
  /** Where it arrives: the user's own wallet there unless given. */
  recipient?: string;
  maxSlippagePercent?: number;
  /** Which wallet, where both are on the network (Ethereum): "altana" or "privy". */
  wallet?: WalletKind;
};

/** A bridge worked out, as it's kept for the approval: everything to quote it again. */
export type RelayPlan = {
  /** The wallet it leaves from (Altana's, for plans made before Privy's could). */
  wallet?: WalletKind;
  from: string;
  to: string;
  asset: RelayAsset;
  receive: RelayAsset;
  amount: string;
  recipient: string;
  slippageBps: number;
};

type Network = { key: string; name: string; family: string; mainnet: boolean };

/** What the user's approval card shows for a bridge (the approval's `checkout`). */
export interface RelayCheckout {
  app: 'relay';
  walletApp: 'altana' | 'wallet';
  from: Network;
  to: Network;
  wallet: string;
  recipient: string;
  send: { symbol: string; amount: string };
  /** About this much, from Relay's quote. */
  receive: { symbol: string; amount: string };
  minimumReceived: string;
  fees?: string;
  /** About how long it takes to arrive. */
  arrives?: string;
  /** Swapped on the way out first: how, and what stays in the wallet from it. */
  route?: string;
  leftOver?: string;
  spendingLimit?: string;
  /** Approving also makes the wallet's key with the passkey (none yet, or renewed). */
  needsKey?: 'new' | 'renew';
}

/** What a bridge waiting for approval stores. */
export interface RelayApproval {
  plan: RelayPlan;
  /** The least to arrive, in the received token's units. */
  minOut: string;
  checkout: RelayCheckout;
}

/** The plan, the tokens either side, the wallet, and Relay's quote now. */
interface Priced {
  plan: RelayPlan;
  wallet: RelayWallet;
  dest: RelayDestination;
  token: Token;
  out: Token;
  units: bigint;
  /** The bridge's quote: a deposit (of `hop.token` when it swaps first). */
  quote: RelayQuote;
  amountOut: bigint;
  minOut: bigint;
  /** When Relay can't move the coin straight across: swapped on the way out first. */
  hop?: Hop;
}

/** A swap on the network it leaves from, before the bridge: into which coin, and how much. */
interface Hop {
  quote: RelayQuote;
  /** The coin it's swapped into, there. */
  token: Token;
  /** About what the swap gets. */
  swapOut: bigint;
  /** What's bridged: the least the swap gets (the rest stays in the wallet). */
  units: bigint;
}

/** The Relay contracts a bridge calls: the depository, and the swap proxy when it swaps first. */
const contractsOf = (hop?: Hop) => [
  { to: RELAY_DEPOSITORY, signature: DEPOSIT_ERC20 },
  ...(hop
    ? [{ to: RELAY_APPROVAL_PROXY, signature: TRANSFER_AND_MULTICALL }]
    : []),
];

/** The slippage on a stablecoin swap before a bridge: 0.3%, what stays behind at most. */
const HOP_SLIPPAGE_BPS = 30;

const DEPOSIT_ABI = parseAbi([
  'function depositErc20(address depositor, address token, uint256 amount, bytes32 id)',
]);

/** Following a bridge once it's sent: how often, and how long, before calling it on its way. */
const STATUS_CHECKS = 8;
const STATUS_GAP_MS = 2_000;

/**
 * Relay's bridge: moves USDC and USDT from the user's Altana wallet (Celo,
 * BNB Chain, Ethereum) or Privy wallet (Ethereum, Base, Arbitrum,
 * Optimism, Polygon) to other chains (EVM ones, Solana, Tron) through
 * Relay, whose solvers pay it out on the other chain within seconds. The
 * wallet makes one kind of call for it: a deposit into Relay's depository,
 * of exactly the amount approved, for the wallet itself. Every quote Relay
 * hands back is checked against that before it's sent.
 */
@Injectable()
export class RelayBridge {
  constructor(
    private readonly wallets: RelayWallets,
    private readonly altana: AltanaWallets,
    private readonly privy: Wallets,
    private readonly api: RelayApi,
  ) {}

  /** The networks, coins and recipient for a bridge, checked; refused in words. */
  async plan(userId: string, input: RelayBridgeInput): Promise<RelayPlan> {
    const wallet = await this.wallets.pick(
      userId,
      input.from,
      'moves money',
      input.wallet,
    );
    const { chain } = wallet;
    const asset = input.asset.trim().toUpperCase() as RelayAsset;
    if (!RELAY_ASSETS.includes(asset) || !chain.tokens[asset])
      throw new ToolInputError(
        `Relay moves ${RELAY_ASSETS.filter((a) => chain.tokens[a]).join(' or ')} from ${chain.name}.`,
      );
    const dest = RELAY_DESTINATIONS.find((d) => d.key === input.to);
    if (!dest || dest.key === chain.key)
      throw new ToolInputError(
        `It can go to: ${RELAY_DESTINATIONS.filter((d) => d.key !== chain.key)
          .map((d) => d.key)
          .join(', ')}.`,
      );
    const receive = this.receiving(asset, input.receive, dest);
    const units = toUnits(input.amount, chain.tokens[asset].decimals);
    const recipient = input.recipient?.trim()
      ? checkedAddress(input.recipient.trim(), dest)
      : await this.ownAddress(userId, wallet, dest);
    return {
      wallet: wallet.kind,
      from: chain.key,
      to: dest.key,
      asset,
      receive,
      amount: fromUnits(units, chain.tokens[asset].decimals),
      recipient,
      slippageBps: slippageBps(input.maxSlippagePercent),
    };
  }

  /** Everything to know before bridging, without sending anything. */
  async quote(userId: string, agentId: string, plan: RelayPlan) {
    const priced = await this.price(userId, plan);
    const ready = await this.ready(agentId, priced);
    const { wallet, dest, token, out, units, amountOut, minOut } = priced;
    return {
      from: wallet.chain.name,
      wallet: wallet.name,
      to: dest.name,
      send: amount(units, token),
      arrives: `about ${amount(amountOut, out)}`,
      atLeast: amount(minOut, out),
      ...(feesOf(...quotesOf(priced)) && { fees: feesOf(...quotesOf(priced)) }),
      ...(arrivesIn(priced.quote) && { time: arrivesIn(priced.quote) }),
      ...(priced.hop && {
        route: routeOf(priced, priced.hop),
        leftOver: leftOverOf(priced, priced.hop),
      }),
      recipient: plan.recipient,
      canBridge: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
      ...(ready.needsKey &&
        !ready.problems.length && {
          passkey:
            "The user approves the bridge with their passkey, which also sets up the wallet's key: nothing else to set up. Just ask for the bridge.",
        }),
    };
  }

  /** A bridge to approve: every check a quote makes, and the card. */
  async review(userId: string, agentId: string, plan: RelayPlan) {
    const priced = await this.price(userId, plan);
    const [ready, limit] = await Promise.all([
      this.ready(agentId, priced),
      priced.wallet.limit(agentId),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(`${ready.problems.join(' ')} Nothing was sent.`);
    const { wallet, dest, token, out, units, amountOut, minOut } = priced;
    const { chain } = wallet;
    const fees = feesOf(...quotesOf(priced));
    const time = arrivesIn(priced.quote);
    const hop = priced.hop;
    const checkout: RelayCheckout = {
      app: 'relay',
      walletApp: wallet.walletApp,
      from: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      to: {
        key: dest.key,
        name: dest.name,
        family: dest.family,
        mainnet: true,
      },
      wallet: wallet.address,
      recipient: plan.recipient,
      send: { symbol: token.symbol, amount: fromUnits(units, token.decimals) },
      receive: {
        symbol: out.symbol,
        amount: significant(amountOut, out.decimals, 6),
      },
      minimumReceived: amount(minOut, out),
      ...(fees && { fees }),
      ...(time && { arrives: time }),
      ...(hop && {
        route: routeOf(priced, hop),
        leftOver: leftOverOf(priced, hop),
      }),
      ...(limit && { spendingLimit: limit }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
    };
    const approval: RelayApproval = {
      plan,
      minOut: minOut.toString(),
      checkout,
    };
    return {
      input: approval,
      title: `Bridge ${checkout.send.amount} ${token.symbol} to ${dest.name}`,
      detail: [
        `${amount(units, token)}, ${chain.name} → ${dest.name}`,
        `About ${amount(amountOut, out)} arrives, at least ${checkout.minimumReceived}`,
        ...(hop ? [routeOf(priced, hop)] : []),
        ...(fees ? [`Fees: ${fees}`] : []),
        `To: ${plan.recipient}`,
      ].join('\n'),
    };
  }

  /**
   * Bridges from the wallet, after the same checks, at Relay's price now:
   * never for less than `approvedMinOut`. Relay's transaction is checked
   * (its depository, for this wallet, this token and amount) and sent with
   * makbots' own approval of exactly that amount (one batch from Altana;
   * one after another from Privy). Then it's followed until it arrives, or
   * for a while.
   */
  async bridge(
    userId: string,
    agentId: string,
    plan: RelayPlan,
    approvedMinOut: bigint,
  ) {
    const priced = await this.price(userId, plan);
    const { problems, needsKey } = await this.ready(agentId, priced);
    if (needsKey && !problems.length)
      problems.push(
        "You can't spend from this wallet yet: the user lets you when they approve a bridge with their passkey.",
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was sent.`);
    const { wallet, dest, token, out, units, amountOut, quote, hop } = priced;
    const { chain } = wallet;
    if (amountOut < approvedMinOut)
      throw new ToolInputError(
        `The price moved: about ${amount(amountOut, out)} would now arrive, under the ${amount(approvedMinOut, out)} approved. Nothing was sent. Ask again for a new price.`,
      );
    const calls = hop
      ? [
          ...swapCalls(hop.quote, {
            chain,
            wallet: wallet.address,
            tokenIn: token,
            amountIn: units,
          }),
          ...checked(quote, {
            chain,
            wallet: wallet.address,
            token: hop.token,
            units: hop.units,
          }),
        ]
      : checked(quote, { chain, wallet: wallet.address, token, units });
    if (hop) await this.dryRun(priced, hop, calls);
    const result = await wallet.send(agentId, calls, contractsOf(hop));
    const status = await this.follow(quote.requestId);
    return {
      from: chain.name,
      to: dest.name,
      sent: amount(units, token),
      arrives: `about ${amount(amountOut, out)}`,
      recipient: plan.recipient,
      status:
        status === 'success'
          ? 'arrived'
          : status === 'refund'
            ? 'refunded'
            : 'on its way',
      ...(result.hash && { link: `${chain.explorer}/tx/${result.hash}` }),
      tracking: `https://relay.link/transaction/${quote.requestId}`,
      ...(hop && { leftOver: leftOverOf(priced, hop) }),
      note:
        status === 'success'
          ? `Arrived on ${dest.name}.`
          : status === 'refund'
            ? `Relay couldn't pay it out on ${dest.name}, so it went back to the wallet on ${chain.name}.`
            : `Sent from ${chain.name}; it usually arrives on ${dest.name} within a minute.`,
    };
  }

  /**
   * A swap-then-bridge run as the wallet without sending it: refused unless
   * every call goes through, it gives at most the coin sold, the swap gets
   * at least what's bridged (what it gets is never less than what leaves),
   * and nothing else leaves the wallet.
   */
  private async dryRun(p: Priced, hop: Hop, calls: WalletCall[]) {
    let run: { ok: boolean; changes: Record<string, bigint> };
    try {
      run = await p.wallet.simulate(calls);
    } catch {
      throw new IntegrationApiError(
        503,
        "Couldn't check the bridge before sending it, so nothing was sent. Try again in a moment.",
      );
    }
    const sold = p.token.address.toLowerCase();
    const mid = hop.token.address.toLowerCase();
    const fine =
      run.ok &&
      (run.changes[sold] ?? 0n) >= -p.units &&
      (run.changes[mid] ?? 0n) >= 0n &&
      Object.entries(run.changes).every(
        ([token, diff]) => token === sold || token === mid || diff >= 0n,
      );
    if (!fine)
      throw new ToolInputError(
        `Relay's swap before the bridge didn't check out when run before sending (${
          run.ok ? 'it would take more than approved' : 'it would fail'
        }). Nothing was sent.`,
      );
  }

  /** Where it is with Relay, checked a few times (it often arrives in seconds). */
  private async follow(requestId: string) {
    let last: string | undefined;
    for (let i = 0; i < STATUS_CHECKS; i++) {
      last = await this.api
        .status(requestId)
        .then((s) => s.status)
        .catch(() => last);
      if (last === 'success' || last === 'refund') return last;
      await new Promise((r) => setTimeout(r, STATUS_GAP_MS));
    }
    return last;
  }

  /** The plan priced by Relay now, and the least to accept. */
  private async price(userId: string, plan: RelayPlan): Promise<Priced> {
    if (!this.api.configured())
      throw new ToolInputError(
        "Relay isn't available right now. Nothing was sent.",
      );
    const wallet = await this.wallets.pick(
      userId,
      plan.from,
      'moves money',
      plan.wallet ?? 'altana',
    );
    const { chain } = wallet;
    const dest = RELAY_DESTINATIONS.find((d) => d.key === plan.to)!;
    const token = chain.tokens[plan.asset]!;
    const outToken = dest.tokens[plan.receive]!;
    const out: Token = {
      symbol: plan.receive,
      address: outToken.address as Address,
      decimals: outToken.decimals,
    };
    const units = toUnits(plan.amount, token.decimals);
    const bridgeQuote = (from: Token, sent: bigint) =>
      this.api.quote({
        user: wallet.address,
        recipient: plan.recipient,
        originChainId: chain.chainId,
        destinationChainId: dest.chainId,
        originCurrency: from.address,
        destinationCurrency: outToken.address,
        amount: sent.toString(),
        tradeType: 'EXACT_INPUT',
        slippageTolerance: String(plan.slippageBps),
      });
    let quote = await bridgeQuote(token, units);
    let hop: Hop | undefined;
    // Not a plain deposit (Relay would swap on the way): swap first with a
    // checked Relay swap, then bridge the coin that arrives, if the network
    // has it; else refused as it is.
    const mid = chain.tokens[plan.receive];
    const want = { chain, wallet: wallet.address, token, units };
    if (!isDeposit(quote, want)) {
      if (plan.asset === plan.receive || !mid) checked(quote, want);
      hop = await this.hop(wallet, token, mid!, units);
      quote = await bridgeQuote(hop.token, hop.units);
    }
    const amountOut = BigInt(quote.details?.currencyOut?.amount ?? '0');
    if (amountOut === 0n)
      throw new ToolInputError(
        `Relay has no route for ${token.symbol} from ${chain.name} to ${dest.name} right now.`,
      );
    const ours = (amountOut * BigInt(10_000 - plan.slippageBps)) / 10_000n;
    const theirs = quote.details.currencyOut.minimumAmount;
    // The higher of Relay's minimum and ours: never less than the slippage allows.
    const minOut = theirs && BigInt(theirs) > ours ? BigInt(theirs) : ours;
    return {
      plan,
      wallet,
      dest,
      token,
      out,
      units,
      quote,
      amountOut,
      minOut,
      ...(hop && { hop }),
    };
  }

  /** Relay's swap on the network it leaves from, into the coin to bridge: what it gets, and the least. */
  private async hop(
    wallet: RelayWallet,
    token: Token,
    into: Token,
    units: bigint,
  ): Promise<Hop> {
    const quote = await this.api.quote({
      user: wallet.address,
      recipient: wallet.address,
      originChainId: wallet.chain.chainId,
      destinationChainId: wallet.chain.chainId,
      originCurrency: token.address,
      destinationCurrency: into.address,
      amount: units.toString(),
      tradeType: 'EXACT_INPUT',
      slippageTolerance: String(HOP_SLIPPAGE_BPS),
    });
    const swapOut = BigInt(quote.details?.currencyOut?.amount ?? '0');
    if (swapOut === 0n)
      throw new ToolInputError(
        `Relay has no route for ${token.symbol} to ${into.symbol} on ${wallet.chain.name} right now.`,
      );
    const ours = (swapOut * BigInt(10_000 - HOP_SLIPPAGE_BPS)) / 10_000n;
    const theirs = quote.details.currencyOut.minimumAmount;
    const least = theirs && BigInt(theirs) > ours ? BigInt(theirs) : ours;
    return { quote, token: into, swapOut, units: least };
  }

  /** Whether this agent can make the bridge: the wallet's say (a key, its limit, tokens turned on), and enough of the coin. */
  private async ready(agentId: string, p: Priced) {
    const [ready, has] = await Promise.all([
      p.wallet.ready(agentId, {
        spends: { token: p.token, units: p.units },
        tokens: [p.token, ...(p.hop ? [p.hop.token] : [])],
        contracts: contractsOf(p.hop),
      }),
      p.wallet.balance(p.token),
    ]);
    const problems = [...ready.problems];
    if (has < p.units)
      problems.push(
        `The wallet has only ${amount(has, p.token)} on ${p.wallet.chain.name}.`,
      );
    return { problems, needsKey: ready.needsKey };
  }

  /** What arrives: as asked, else the same coin, else the one the chain has. */
  private receiving(
    asset: RelayAsset,
    wanted: string | undefined,
    dest: RelayDestination,
  ): RelayAsset {
    const has = RELAY_ASSETS.filter((a) => dest.tokens[a]);
    const want = wanted?.trim().toUpperCase() as RelayAsset | undefined;
    if (want) {
      if (!has.includes(want))
        throw new ToolInputError(
          `On ${dest.name} it can arrive as ${has.join(' or ')}.`,
        );
      return want;
    }
    return dest.tokens[asset] ? asset : has[0];
  }

  /**
   * The user's own wallet on the other chain: the same wallet on its own
   * networks; else the other wallet where it is (Altana on Celo, BNB Chain,
   * Ethereum; Privy on its networks, Solana and Tron). None: they give an
   * address.
   */
  private async ownAddress(
    userId: string,
    wallet: RelayWallet,
    dest: RelayDestination,
  ): Promise<string> {
    if (RelayWallets.networks(wallet.kind).includes(dest.key))
      return wallet.address;
    if (chainNamed(dest.key)) {
      const altana = await this.altana
        .walletOf(userId)
        .then((w) => w.wallet)
        .catch(() => undefined);
      if (altana) return altana;
    }
    const privy = await this.privy.addresses(userId);
    const own =
      privy &&
      { evm: privy.evm, solana: privy.solana, tron: privy.tron }[dest.kind];
    if (own) return own;
    throw new ToolInputError(
      `The user has no wallet of their own on ${dest.name} here: ask them for the ${dest.name} address it goes to (or they connect the Privy wallet, which has one).`,
    );
  }
}

/**
 * The calls to send for a quote, after checking Relay's: the deposit only
 * into Relay's depository, on this chain, for this wallet, of this token
 * and exactly this amount, nothing else attached; and makbots' own approval
 * of that amount to the depository (Relay's isn't used).
 */
export function checked(
  quote: RelayQuote,
  want: {
    chain: { chainId: number };
    wallet: Address;
    token: Token;
    units: bigint;
  },
): WalletCall[] {
  const refuse = (): never => {
    throw new ToolInputError(
      "Relay's quote isn't a plain deposit of what was approved, so nothing was sent. Bridging that would need a swap first: try USDC to USDC or USDT to USDT.",
    );
  };
  const txs = quote.steps.flatMap((s) =>
    (s.items?.map((i) => i.data) ?? (s.data ? [s.data] : [])).map((tx) => ({
      id: s.id,
      tx,
    })),
  );
  const deposits = txs.filter((t) => t.id !== 'approve');
  if (deposits.length !== 1) refuse();
  const { tx } = deposits[0];
  if (
    tx.chainId !== want.chain.chainId ||
    !same(tx.to, RELAY_DEPOSITORY) ||
    BigInt(tx.value || '0') !== 0n ||
    tx.data.slice(0, 10).toLowerCase() !== toFunctionSelector(DEPOSIT_ERC20)
  )
    refuse();
  let args: readonly unknown[] = [];
  try {
    args = decodeFunctionData({ abi: DEPOSIT_ABI, data: tx.data as Hex }).args;
  } catch {
    refuse();
  }
  const [depositor, token, units] = args as [Address, Address, bigint];
  if (
    !same(depositor, want.wallet) ||
    !same(token, want.token.address) ||
    units !== want.units
  )
    refuse();
  // Every approval Relay asks for must be this token's, to the depository, no more.
  for (const a of txs.filter((t) => t.id === 'approve')) {
    if (!same(a.tx.to, want.token.address)) refuse();
    try {
      const d = decodeFunctionData({ abi: erc20Abi, data: a.tx.data as Hex });
      const [spender, most] = d.args as [Address, bigint];
      if (
        d.functionName !== 'approve' ||
        !same(spender, RELAY_DEPOSITORY) ||
        most > want.units
      )
        refuse();
    } catch {
      refuse();
    }
  }
  return [
    {
      to: getAddress(want.token.address),
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [RELAY_DEPOSITORY, want.units],
      }),
      step: `approving ${amount(want.units, want.token)} for Relay`,
    },
    {
      to: RELAY_DEPOSITORY,
      data: tx.data as Hex,
      step: `the deposit of ${amount(want.units, want.token)} into Relay`,
    },
  ];
}

/** Whether Relay's quote is a plain deposit of what's sent (checked() accepts it). */
function isDeposit(
  quote: RelayQuote,
  want: Parameters<typeof checked>[1],
): boolean {
  try {
    checked(quote, want);
    return true;
  } catch {
    return false;
  }
}

/** Relay's quotes for it: the swap first, if any, and the bridge. */
const quotesOf = (p: Priced) => (p.hop ? [p.hop.quote, p.quote] : [p.quote]);

/** "Swaps 10 USDT to USDC on Celo first, then bridges 9.95 USDC". */
const routeOf = (p: Priced, hop: Hop) =>
  `Swaps ${amount(p.units, p.token)} to ${hop.token.symbol} on ${p.wallet.chain.name} first, then bridges ${amount(hop.units, hop.token)}`;

/** What the swap gets beyond what's bridged: it stays in the wallet. */
const leftOverOf = (p: Priced, hop: Hop) =>
  `about ${amount(hop.swapOut > hop.units ? hop.swapOut - hop.units : 0n, hop.token)} stays in the wallet on ${p.wallet.chain.name}`;

/** An address on the other chain, in its own format; refused in words. */
function checkedAddress(address: string, dest: RelayDestination): string {
  const ok: Record<AddressKind, boolean> = {
    evm: isAddress(address, { strict: false }),
    solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address),
    tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address),
  };
  if (!ok[dest.kind])
    throw new ToolInputError(`"${address}" isn't a ${dest.name} address.`);
  return dest.kind === 'evm' ? getAddress(address) : address;
}

/** "about 5 seconds", from Relay's estimate. */
function arrivesIn(quote: RelayQuote): string | undefined {
  const s = quote.details?.timeEstimate;
  if (typeof s !== 'number' || !(s > 0)) return undefined;
  return s < 90
    ? `about ${Math.max(1, Math.round(s))} seconds`
    : `about ${Math.round(s / 60)} minutes`;
}

function slippageBps(percent?: number) {
  if (percent === undefined) return DEFAULT_SLIPPAGE_BPS;
  const bps = Math.round(percent * 100);
  if (!(bps > 0) || bps > MAX_SLIPPAGE_BPS)
    throw new ToolInputError('Slippage must be above 0% and at most 5%.');
  return bps;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
