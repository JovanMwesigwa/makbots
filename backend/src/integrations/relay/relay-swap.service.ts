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
import type { Token } from '../altana/altana-network.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import type { SwapOffer } from '../swaps/swap-sources.js';
import { RelayApi, feesOf, type RelayQuote } from './relay.api.js';
import {
  DEFAULT_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  RELAY_APPROVAL_PROXY,
  TRANSFER_AND_MULTICALL,
} from './relay-network.js';
import {
  RelayWallets,
  amount,
  changeKey,
  isNative,
  type RelayWallet,
  type WalletCall,
  type WalletKind,
} from './relay-wallet.js';

export type RelayTrade = {
  chain: string;
  /** Which wallet, where both are on the network (Ethereum): "altana" or "privy". */
  wallet?: WalletKind;
  /** The token sold: a symbol or contract address. */
  from: string;
  /** The token bought. */
  to: string;
  amount: string;
  maxSlippagePercent?: number;
};

/** What the user's swap card shows (the client's SwapCheckout). */
export interface RelaySwapCheckout {
  walletApp: 'altana' | 'wallet';
  app: 'relay';
  chain: { key: string; name: string; family: string; mainnet: boolean };
  wallet: string;
  sell: { symbol: string; amount: string };
  buy: { symbol: string; amount: string };
  minimumReceived: string;
  balanceAfter: string;
  rate: string;
  maxSlippage: string;
  /** Relay's fee, in USD. */
  fee?: string;
  spendingLimit?: string;
  needsKey?: 'new' | 'renew';
}

/** What a Relay swap waiting for approval stores. */
export interface RelaySwapApproval {
  trade: RelayTrade;
  /** The least to get, in the bought token's units. */
  minOut: string;
  checkout: RelaySwapCheckout;
}

interface Priced {
  wallet: RelayWallet;
  tokenIn: Token;
  tokenOut: Token;
  amountIn: bigint;
  slippage: number;
  quote: RelayQuote;
  amountOut: bigint;
  minOut: bigint;
}

const PROXY_ABI = parseAbi([
  'function transferAndMulticall(address[] tokens, uint256[] amounts, (address target, bool allowFailure, uint256 value, bytes callData)[] calls, address refundTo, address nftRecipient, bytes metadata)',
]);

/** The one Relay contract a swap calls. */
const CONTRACTS = [
  { to: RELAY_APPROVAL_PROXY, signature: TRANSFER_AND_MULTICALL },
];

/**
 * Swapping on one network through Relay, from the user's Altana or Privy
 * wallet (RelayWallet): Relay routes across the exchanges there and hands
 * back a call to its approval proxy. That call can run any route, so
 * before it's sent it's checked twice: its arguments (it pulls only the
 * token sold, exactly the amount approved, and refunds go to the wallet),
 * and a run without sending it (the wallet gives at most that amount, gets
 * at least the minimum approved, and loses nothing else). What's bought
 * stays in the wallet.
 */
@Injectable()
export class RelaySwap {
  constructor(
    private readonly wallets: RelayWallets,
    private readonly api: RelayApi,
  ) {}

  /** Everything to know before swapping, without sending anything. */
  async quote(userId: string, agentId: string, trade: RelayTrade) {
    const p = await this.price(userId, trade);
    const ready = await this.ready(agentId, p);
    return {
      chain: p.wallet.chain.name,
      wallet: p.wallet.name,
      sell: amount(p.amountIn, p.tokenIn),
      get: `about ${amount(p.amountOut, p.tokenOut)}`,
      rate: rate(p),
      maxSlippage: percent(p.slippage),
      minimumReceived: amount(p.minOut, p.tokenOut),
      ...(feesOf(p.quote) && { relayFee: feesOf(p.quote) }),
      canSwap: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
      ...(ready.needsKey &&
        !ready.problems.length && {
          passkey:
            "The user approves the swap with their passkey, which also sets up the wallet's key: nothing else to set up. Just ask for the swap.",
        }),
    };
  }

  /**
   * Its price for find_best_swap, to compare with other apps': from the
   * user's wallet on the network, or the better of the two (Ethereum), with
   * which one to say when swapping.
   */
  async offer(
    userId: string,
    agentId: string,
    trade: RelayTrade,
  ): Promise<SwapOffer> {
    const kinds = await this.wallets.on(userId, trade.chain);
    if (kinds.length < 2) return this.offerFrom(userId, agentId, trade);
    const offers = await Promise.allSettled(
      kinds.map((wallet) =>
        this.offerFrom(userId, agentId, { ...trade, wallet }),
      ),
    );
    const priced = offers.flatMap((o, i) =>
      o.status === 'fulfilled'
        ? [{ ...o.value, swapInput: { wallet: kinds[i] } }]
        : [],
    );
    if (!priced.length) throw (offers[0] as PromiseRejectedResult).reason;
    return priced.sort(
      (a, b) =>
        Number(b.canSwap) - Number(a.canSwap) ||
        (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0),
    )[0];
  }

  private async offerFrom(
    userId: string,
    agentId: string,
    trade: RelayTrade,
  ): Promise<SwapOffer> {
    const p = await this.price(userId, trade);
    const ready = await this.ready(agentId, p);
    const fees = feesOf(p.quote);
    return {
      amountOut: p.amountOut,
      tokenOut: p.tokenOut,
      get: `about ${amount(p.amountOut, p.tokenOut)}`,
      minimumReceived: amount(p.minOut, p.tokenOut),
      ...(fees && { fees: `${fees}, included` }),
      wallet: p.wallet.name,
      canSwap: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
    };
  }

  /** A swap to approve: every check a quote makes, and the card. */
  async review(userId: string, agentId: string, trade: RelayTrade) {
    const p = await this.price(userId, trade);
    const [ready, limit] = await Promise.all([
      this.ready(agentId, p),
      p.wallet.limit(agentId),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was swapped.`,
      );
    const fee = feesOf(p.quote);
    const { chain } = p.wallet;
    const checkout: RelaySwapCheckout = {
      walletApp: p.wallet.walletApp,
      app: 'relay',
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet: p.wallet.address,
      sell: {
        symbol: p.tokenIn.symbol,
        amount: fromUnits(p.amountIn, p.tokenIn.decimals),
      },
      buy: {
        symbol: p.tokenOut.symbol,
        amount: significant(p.amountOut, p.tokenOut.decimals, 6),
      },
      minimumReceived: amount(p.minOut, p.tokenOut),
      balanceAfter: amount(ready.has - p.amountIn, p.tokenIn),
      rate: rate(p),
      maxSlippage: percent(p.slippage),
      ...(fee && { fee }),
      ...(limit && { spendingLimit: limit }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
    };
    // Kept with the wallet it's from: the swap is made from that one.
    const approval: RelaySwapApproval = {
      trade: { ...trade, wallet: p.wallet.kind },
      minOut: p.minOut.toString(),
      checkout,
    };
    return {
      input: approval,
      title: `Swap ${checkout.sell.amount} ${p.tokenIn.symbol} for ${p.tokenOut.symbol}`,
      detail: [
        `Sell: ${amount(p.amountIn, p.tokenIn)}`,
        `Get: about ${amount(p.amountOut, p.tokenOut)}`,
        `At least: ${checkout.minimumReceived}`,
        `On: ${chain.name}, through Relay, from the ${p.wallet.name} wallet`,
      ].join('\n'),
    };
  }

  /**
   * Swaps from the wallet at Relay's price now, never for less than
   * `approvedMinOut`: Relay's call checked, then run without sending it,
   * then sent with makbots' own approval of exactly the amount sold.
   */
  async swap(
    userId: string,
    agentId: string,
    trade: RelayTrade,
    approvedMinOut: bigint,
  ) {
    const p = await this.price(userId, trade);
    const { problems, needsKey } = await this.ready(agentId, p);
    if (needsKey && !problems.length)
      problems.push(
        "You can't spend from this wallet yet: the user lets you when they approve a swap with their passkey.",
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was swapped.`);
    if (p.amountOut < approvedMinOut)
      throw new ToolInputError(
        `The price moved: it would now get about ${amount(p.amountOut, p.tokenOut)}, under the ${amount(approvedMinOut, p.tokenOut)} approved. Nothing was swapped. Ask again for a new price.`,
      );
    const calls = swapCalls(p.quote, {
      chain: p.wallet.chain,
      wallet: p.wallet.address,
      tokenIn: p.tokenIn,
      amountIn: p.amountIn,
    });
    await this.dryRun(p, calls, approvedMinOut);
    const result = await p.wallet.send(agentId, calls, CONTRACTS);
    return {
      chain: p.wallet.chain.name,
      sold: amount(p.amountIn, p.tokenIn),
      bought: `about ${amount(p.amountOut, p.tokenOut)}`,
      atLeast: amount(approvedMinOut, p.tokenOut),
      ...(result.hash && {
        link: `${p.wallet.chain.explorer}/tx/${result.hash}`,
      }),
      ...(result.pending && { note: 'Sent, still being confirmed.' }),
    };
  }

  /**
   * The swap run as the wallet without sending it: refused unless every
   * call goes through, it gives at most the amount sold, gets at least the
   * least approved, and nothing else leaves the wallet (but the network's
   * coin for the fee, when it's what's bought).
   */
  private async dryRun(p: Priced, calls: WalletCall[], least: bigint) {
    let run: { ok: boolean; changes: Record<string, bigint> };
    try {
      run = await p.wallet.simulate(calls);
    } catch {
      throw new IntegrationApiError(
        503,
        "Couldn't check the swap before sending it, so nothing was swapped. Try again in a moment.",
      );
    }
    const inKey = changeKey(p.tokenIn);
    const outKey = changeKey(p.tokenOut);
    const sold = run.changes[inKey] ?? 0n;
    const got = run.changes[outKey] ?? 0n;
    const otherLoss = Object.entries(run.changes).some(
      ([token, diff]) => token !== inKey && token !== outKey && diff < 0n,
    );
    if (!run.ok || sold < -p.amountIn || got < least || otherLoss)
      throw new ToolInputError(
        `Relay's swap didn't check out when run before sending (${
          !run.ok
            ? 'it would fail'
            : got < least
              ? `it would get ${amount(got > 0n ? got : 0n, p.tokenOut)}, under the ${amount(least, p.tokenOut)} approved`
              : 'it would take more than approved'
        }). Nothing was swapped.`,
      );
  }

  /** The wallet, the tokens, the amount, Relay's price now, and the least to accept. */
  private async price(userId: string, trade: RelayTrade): Promise<Priced> {
    if (!this.api.configured())
      throw new ToolInputError("Relay swaps aren't available right now.");
    const wallet = await this.wallets.pick(
      userId,
      trade.chain,
      'swaps',
      trade.wallet,
    );
    const [tokenIn, tokenOut] = await Promise.all([
      token(wallet, trade.from),
      token(wallet, trade.to),
    ]);
    if (same(tokenIn.address, tokenOut.address))
      throw new ToolInputError('That swaps a token for itself.');
    if (isNative(tokenIn))
      throw new ToolInputError(
        `Relay swaps sell tokens, not ${tokenIn.symbol} itself: sell ${wallet.known.find((t) => t.symbol.startsWith('W'))?.symbol ?? 'a token'} or another token instead.`,
      );
    const amountIn = toUnits(trade.amount, tokenIn.decimals);
    const slippage = slippageBps(trade.maxSlippagePercent);
    const quote = await this.api.quote({
      user: wallet.address,
      recipient: wallet.address,
      originChainId: wallet.chain.chainId,
      destinationChainId: wallet.chain.chainId,
      originCurrency: tokenIn.address,
      destinationCurrency: tokenOut.address,
      amount: amountIn.toString(),
      tradeType: 'EXACT_INPUT',
      slippageTolerance: String(slippage),
    });
    const amountOut = BigInt(quote.details?.currencyOut?.amount ?? '0');
    if (amountOut === 0n)
      throw new ToolInputError(
        `Relay has no route for ${tokenIn.symbol} to ${tokenOut.symbol} on ${wallet.chain.name} right now.`,
      );
    const ours = (amountOut * BigInt(10_000 - slippage)) / 10_000n;
    const theirs = quote.details.currencyOut.minimumAmount;
    const minOut = theirs && BigInt(theirs) > ours ? BigInt(theirs) : ours;
    return {
      wallet,
      tokenIn,
      tokenOut,
      amountIn,
      slippage,
      quote,
      amountOut,
      minOut,
    };
  }

  /** Whether this agent can make it: the wallet's say (a key, its limit, tokens turned on), and enough of the token. */
  private async ready(agentId: string, p: Priced) {
    const [ready, has] = await Promise.all([
      p.wallet.ready(agentId, {
        spends: { token: p.tokenIn, units: p.amountIn },
        tokens: [p.tokenIn],
        contracts: CONTRACTS,
      }),
      p.wallet.balance(p.tokenIn),
    ]);
    const problems = [...ready.problems];
    if (has < p.amountIn)
      problems.push(
        `The wallet has only ${amount(has, p.tokenIn)} on ${p.wallet.chain.name}.`,
      );
    return { problems, has, needsKey: ready.needsKey };
  }
}

/** A token by symbol or address: the wallet's known ones, its coin (to buy), or any by address. */
async function token(wallet: RelayWallet, wanted: string): Promise<Token> {
  const w = wanted.trim().toLowerCase();
  const found =
    wallet.known.find(
      (t) => t.symbol.toLowerCase() === w || t.address.toLowerCase() === w,
    ) ??
    (wallet.chain.native.toLowerCase() === w
      ? // "ETH", "POL": the coin itself where the wallet holds it (Privy);
        // else wrapped (WETH, WBNB), as Altana's wallets hold tokens.
        (wallet.nativeOut ??
        wallet.known.find((t) => t.symbol.toLowerCase() === `w${w}`))
      : undefined);
  if (found) return found;
  if (isAddress(wanted.trim(), { strict: false }))
    return wallet.tokenInfo(getAddress(wanted.trim()));
  throw new ToolInputError(
    `"${wanted}" isn't a token Relay knows here. Use ${[...wallet.known.map((t) => t.symbol), ...(wallet.nativeOut ? [wallet.nativeOut.symbol] : [])].join(', ')}, or a token's contract address.`,
  );
}

/**
 * The calls to send for a Relay swap, after checking Relay's: one call to
 * its approval proxy on this chain, pulling only the token sold and exactly
 * the amount, refunds to the wallet, nothing else attached; approvals only
 * of that token to the proxy, no more than the amount. makbots' own
 * approval is sent, not Relay's.
 */
export function swapCalls(
  quote: RelayQuote,
  want: {
    chain: { chainId: number };
    wallet: Address;
    tokenIn: Token;
    amountIn: bigint;
  },
): WalletCall[] {
  const refuse = (): never => {
    throw new ToolInputError(
      "Relay's swap isn't what was approved, so nothing was swapped.",
    );
  };
  const txs = quote.steps.flatMap((s) =>
    (s.items?.map((i) => i.data) ?? (s.data ? [s.data] : [])).map((tx) => ({
      id: s.id,
      tx,
    })),
  );
  const swaps = txs.filter((t) => t.id !== 'approve');
  if (swaps.length !== 1) refuse();
  const { tx } = swaps[0];
  if (
    tx.chainId !== want.chain.chainId ||
    !same(tx.to, RELAY_APPROVAL_PROXY) ||
    BigInt(tx.value || '0') !== 0n ||
    tx.data.slice(0, 10).toLowerCase() !==
      toFunctionSelector(TRANSFER_AND_MULTICALL)
  )
    refuse();
  let args: readonly unknown[] = [];
  try {
    args = decodeFunctionData({ abi: PROXY_ABI, data: tx.data as Hex }).args;
  } catch {
    refuse();
  }
  const [tokens, amounts, , refundTo, nftRecipient] = args as [
    readonly Address[],
    readonly bigint[],
    unknown,
    Address,
    Address,
  ];
  if (
    tokens.length !== 1 ||
    amounts.length !== 1 ||
    !same(tokens[0], want.tokenIn.address) ||
    amounts[0] !== want.amountIn ||
    !same(refundTo, want.wallet) ||
    !same(nftRecipient, want.wallet)
  )
    refuse();
  for (const a of txs.filter((t) => t.id === 'approve')) {
    if (!same(a.tx.to, want.tokenIn.address)) refuse();
    try {
      const d = decodeFunctionData({ abi: erc20Abi, data: a.tx.data as Hex });
      const [spender, most] = d.args as [Address, bigint];
      if (
        d.functionName !== 'approve' ||
        !same(spender, RELAY_APPROVAL_PROXY) ||
        most > want.amountIn
      )
        refuse();
    } catch {
      refuse();
    }
  }
  return [
    {
      to: getAddress(want.tokenIn.address),
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [RELAY_APPROVAL_PROXY, want.amountIn],
      }),
      step: `approving ${amount(want.amountIn, want.tokenIn)} for Relay`,
    },
    {
      to: RELAY_APPROVAL_PROXY,
      data: tx.data as Hex,
      step: `the swap of ${amount(want.amountIn, want.tokenIn)}`,
    },
  ];
}

function rate(p: Priced) {
  const perOne = (p.amountOut * 10n ** BigInt(p.tokenIn.decimals)) / p.amountIn;
  return `1 ${p.tokenIn.symbol} ≈ ${significant(perOne, p.tokenOut.decimals)} ${p.tokenOut.symbol}`;
}

function slippageBps(percent?: number) {
  if (percent === undefined) return DEFAULT_SLIPPAGE_BPS;
  const bps = Math.round(percent * 100);
  if (!(bps > 0) || bps > MAX_SLIPPAGE_BPS)
    throw new ToolInputError('Slippage must be above 0% and at most 5%.');
  return bps;
}

const percent = (bps: number) => `${bps / 100}%`;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
