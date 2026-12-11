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
import {
  DappWallets,
  amount,
  changeKey,
  isNative,
  type Dapp,
  type DappWallet,
  type WalletCall,
  type WalletKind,
} from '../wallets/dapp-wallets.js';
import { ZeroXApi, type ZeroXQuote } from './zerox.api.js';
import {
  ALLOWANCE_HOLDER,
  DEFAULT_SLIPPAGE_BPS,
  EXEC,
  MAX_SLIPPAGE_BPS,
  ZEROX_NATIVE,
  ZEROX_NETWORKS,
  ZEROX_TOKENS,
} from './zerox-network.js';

export type ZeroXTrade = {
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
export interface ZeroXSwapCheckout {
  walletApp: 'altana' | 'wallet';
  app: 'zerox';
  chain: { key: string; name: string; family: string; mainnet: boolean };
  wallet: string;
  sell: { symbol: string; amount: string };
  buy: { symbol: string; amount: string };
  minimumReceived: string;
  balanceAfter: string;
  rate: string;
  maxSlippage: string;
  /** 0x's fee, already in its price. */
  fee?: string;
  networkFee?: string;
  spendingLimit?: string;
  needsKey?: 'new' | 'renew';
  /** A token that takes a tax when bought or sold. */
  warning?: string;
}

/** What a 0x swap waiting for approval stores. */
export interface ZeroXSwapApproval {
  trade: ZeroXTrade;
  /** The least to get, in the bought token's units. */
  minOut: string;
  checkout: ZeroXSwapCheckout;
}

interface Priced {
  wallet: DappWallet;
  tokenIn: Token;
  tokenOut: Token;
  amountIn: bigint;
  slippage: number;
  quote: ZeroXQuote;
  amountOut: bigint;
  minOut: bigint;
}

/** 0x, for the wallet layer: where it swaps, with each wallet. */
const ZEROX: Dapp = {
  name: '0x',
  runs: '0x swaps',
  networks: ZEROX_NETWORKS,
  extraTokens: (key) => (ZEROX_TOKENS[key] ?? []) as Token[],
};

const EXEC_ABI = parseAbi([
  'function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes)',
]);

/** The one 0x contract a swap calls. */
const CONTRACTS = [{ to: ALLOWANCE_HOLDER, signature: EXEC }];

/**
 * Swapping on Ethereum and Base through 0x, from the user's Altana or
 * Privy wallet: 0x routes across the exchanges there (Uniswap, Aerodrome,
 * Curve, market makers…) and hands back a call to its AllowanceHolder.
 * Before it's sent it's checked twice: the call (to AllowanceHolder, the
 * token sold, exactly the amount approved, no coin attached), and a run
 * without sending it (the wallet gives at most that amount, gets at least
 * the minimum approved, and loses nothing else). The token is approved to
 * AllowanceHolder by makbots itself, exactly the amount. What's bought
 * stays in the wallet.
 */
@Injectable()
export class ZeroX {
  constructor(
    private readonly wallets: DappWallets,
    private readonly api: ZeroXApi,
  ) {}

  /** Everything to know before swapping, without sending anything. */
  async quote(userId: string, agentId: string, trade: ZeroXTrade) {
    const p = await this.price(userId, trade, false);
    const [ready, networkFee] = await Promise.all([
      this.ready(agentId, p),
      this.networkFee(p),
    ]);
    const fee = feeOf(p);
    const warning = taxOf(p);
    return {
      chain: p.wallet.chain.name,
      wallet: p.wallet.name,
      sell: amount(p.amountIn, p.tokenIn),
      get: `about ${amount(p.amountOut, p.tokenOut)}`,
      rate: rate(p),
      maxSlippage: percent(p.slippage),
      minimumReceived: amount(p.minOut, p.tokenOut),
      ...(fee && { zeroExFee: fee }),
      ...(networkFee && { networkFee }),
      ...(warning && { warning }),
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
   * Its price for find_best_swap: from the user's wallet on the network,
   * or the better of the two (Ethereum), with which one to say when swapping.
   */
  async offer(
    userId: string,
    agentId: string,
    trade: ZeroXTrade,
  ): Promise<SwapOffer> {
    const kinds = await this.wallets.on(userId, trade.chain, ZEROX);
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
    trade: ZeroXTrade,
  ): Promise<SwapOffer> {
    const p = await this.price(userId, trade, false);
    const [ready, networkFee] = await Promise.all([
      this.ready(agentId, p),
      this.networkFee(p),
    ]);
    const fee = feeOf(p);
    return {
      amountOut: p.amountOut,
      tokenOut: p.tokenOut,
      get: `about ${amount(p.amountOut, p.tokenOut)}`,
      minimumReceived: amount(p.minOut, p.tokenOut),
      ...(fee && { fees: `${fee}, included` }),
      ...(networkFee && { networkFee }),
      wallet: p.wallet.name,
      canSwap: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
    };
  }

  /** A swap to approve: every check a quote makes, and the card. */
  async review(userId: string, agentId: string, trade: ZeroXTrade) {
    const p = await this.price(userId, trade, false);
    const [ready, limit, networkFee] = await Promise.all([
      this.ready(agentId, p),
      p.wallet.limit(agentId),
      this.networkFee(p),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was swapped.`,
      );
    const fee = feeOf(p);
    const warning = taxOf(p);
    const { chain } = p.wallet;
    const checkout: ZeroXSwapCheckout = {
      walletApp: p.wallet.walletApp,
      app: 'zerox',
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
      ...(networkFee && { networkFee }),
      ...(limit && { spendingLimit: limit }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
      ...(warning && { warning }),
    };
    // Kept with the wallet it's from: the swap is made from that one.
    const approval: ZeroXSwapApproval = {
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
        `On: ${chain.name}, through 0x, from the ${p.wallet.name} wallet`,
      ].join('\n'),
    };
  }

  /**
   * Swaps from the wallet at 0x's price now, never for less than
   * `approvedMinOut`: the slippage sent to 0x is tightened so its own
   * on-chain minimum is at least that, its call checked, run without
   * sending it, then sent after makbots' own approval of exactly the amount.
   */
  async swap(
    userId: string,
    agentId: string,
    trade: ZeroXTrade,
    approvedMinOut: bigint,
  ) {
    let p = await this.price(userId, trade, true);
    const { problems, needsKey } = await this.ready(agentId, p);
    if (needsKey && !problems.length)
      problems.push(
        "You can't spend from this wallet yet: the user lets you when they approve a swap with their passkey.",
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was swapped.`);
    const moved = () =>
      new ToolInputError(
        `The price moved: it would now get about ${amount(p.amountOut, p.tokenOut)}, under the ${amount(approvedMinOut, p.tokenOut)} approved. Nothing was swapped. Ask again for a new price.`,
      );
    if (p.amountOut < approvedMinOut) throw moved();
    if (onChainMin(p) < approvedMinOut) {
      // 0x's own minimum is under what was approved: ask again with only
      // the room left above it.
      const bps = Number(
        ((p.amountOut - approvedMinOut) * 10_000n) / p.amountOut,
      );
      p = await this.price(userId, trade, true, bps);
      if (p.amountOut < approvedMinOut || onChainMin(p) < approvedMinOut)
        throw moved();
    }
    const calls = swapCalls(p.quote, {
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
        `0x's swap didn't check out when run before sending (${
          !run.ok
            ? 'it would fail'
            : got < least
              ? `it would get ${amount(got > 0n ? got : 0n, p.tokenOut)}, under the ${amount(least, p.tokenOut)} approved`
              : 'it would take more than approved'
        }). Nothing was swapped.`,
      );
  }

  /**
   * The wallet, the tokens, the amount, 0x's price now (a firm quote, with
   * its transaction, when about to swap), and the least to accept.
   */
  private async price(
    userId: string,
    trade: ZeroXTrade,
    firm: boolean,
    tighterBps?: number,
  ): Promise<Priced> {
    if (!this.api.configured())
      throw new ToolInputError("0x swaps aren't available right now.");
    const wallet = await this.wallets.pick(
      userId,
      trade.chain,
      ZEROX,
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
        `0x swaps here sell tokens, not ${tokenIn.symbol} itself: sell ${wallet.known.find((t) => t.symbol.startsWith('W'))?.symbol ?? 'a token'} or another token instead.`,
      );
    const amountIn = toUnits(trade.amount, tokenIn.decimals);
    const slippage = slippageBps(trade.maxSlippagePercent);
    const ask = {
      chainId: wallet.chain.chainId,
      sellToken: tokenIn.address,
      buyToken: isNative(tokenOut) ? ZEROX_NATIVE : tokenOut.address,
      sellAmount: amountIn.toString(),
      taker: wallet.address,
      slippageBps: tighterBps ?? slippage,
    };
    const quote = await (firm ? this.api.quote(ask) : this.api.price(ask));
    const amountOut = BigInt(quote.buyAmount ?? '0');
    if (!quote.liquidityAvailable || amountOut === 0n)
      throw new ToolInputError(
        `0x has no route for ${tokenIn.symbol} to ${tokenOut.symbol} on ${wallet.chain.name} right now.`,
      );
    const spender = quote.issues?.allowance?.spender;
    if (spender && !same(spender, ALLOWANCE_HOLDER))
      throw new ToolInputError(
        "0x's swap isn't one makbots can check, so nothing was swapped.",
      );
    const ours = (amountOut * BigInt(10_000 - slippage)) / 10_000n;
    const theirs = quote.minBuyAmount;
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

  /** What the network charges for it, in its coin, in words. */
  private networkFee(p: Priced) {
    const gas = p.quote.gas ?? p.quote.transaction?.gas;
    return gas ? p.wallet.networkFee(BigInt(gas)) : Promise.resolve(undefined);
  }
}

/** A token by symbol or address: the wallet's known ones, its coin (to buy), or any by address. */
async function token(wallet: DappWallet, wanted: string): Promise<Token> {
  const w = wanted.trim().toLowerCase();
  const found =
    wallet.known.find(
      (t) => t.symbol.toLowerCase() === w || t.address.toLowerCase() === w,
    ) ??
    (wallet.chain.native.toLowerCase() === w
      ? // "ETH": the coin itself where the wallet holds it (Privy); else
        // WETH, as Altana's wallets hold tokens.
        (wallet.nativeOut ??
        wallet.known.find((t) => t.symbol.toLowerCase() === `w${w}`))
      : undefined);
  if (found) return found;
  if (isAddress(wanted.trim(), { strict: false }))
    return wallet.tokenInfo(getAddress(wanted.trim()));
  throw new ToolInputError(
    `"${wanted}" isn't a token 0x knows by name here. Use ${[...wallet.known.map((t) => t.symbol), ...(wallet.nativeOut ? [wallet.nativeOut.symbol] : [])].join(', ')}, or a token's contract address.`,
  );
}

/**
 * The calls to send for a 0x swap, after checking 0x's: one call to
 * AllowanceHolder's exec, taking only the token sold and exactly the
 * amount, with no coin attached. makbots' own approval of exactly that
 * amount to AllowanceHolder goes first.
 */
export function swapCalls(
  quote: ZeroXQuote,
  want: { wallet: Address; tokenIn: Token; amountIn: bigint },
): WalletCall[] {
  const refuse = (): never => {
    throw new ToolInputError(
      "0x's swap isn't what was approved, so nothing was swapped.",
    );
  };
  const tx = quote.transaction;
  if (
    !tx ||
    !same(tx.to, ALLOWANCE_HOLDER) ||
    BigInt(tx.value || '0') !== 0n ||
    tx.data.slice(0, 10).toLowerCase() !== toFunctionSelector(EXEC)
  )
    return refuse();
  let args: readonly unknown[] = [];
  try {
    args = decodeFunctionData({ abi: EXEC_ABI, data: tx.data as Hex }).args;
  } catch {
    refuse();
  }
  const [, tokenIn, amountIn] = args as [Address, Address, bigint];
  if (!same(tokenIn, want.tokenIn.address) || amountIn !== want.amountIn)
    refuse();
  return [
    {
      to: getAddress(want.tokenIn.address),
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [ALLOWANCE_HOLDER, want.amountIn],
      }),
      step: `approving ${amount(want.amountIn, want.tokenIn)} for 0x`,
    },
    {
      to: ALLOWANCE_HOLDER,
      data: tx.data as Hex,
      step: `the swap of ${amount(want.amountIn, want.tokenIn)}`,
    },
  ];
}

/** The least the swap gets on-chain: 0x's own minimum (none said: what it quotes). */
const onChainMin = (p: Priced) =>
  p.quote.minBuyAmount ? BigInt(p.quote.minBuyAmount) : p.amountOut;

/** 0x's fee, in the token it's taken in, e.g. "0.0075 USDC". */
function feeOf(p: Priced): string | undefined {
  const f = p.quote.fees?.zeroExFee;
  if (!f || BigInt(f.amount || '0') === 0n) return undefined;
  const t = [p.tokenIn, p.tokenOut].find((t) =>
    same(isNative(t) ? ZEROX_NATIVE : t.address, f.token),
  );
  return t ? amount(BigInt(f.amount), t) : undefined;
}

/** A warning when a token takes a tax on the trade. */
function taxOf(p: Priced): string | undefined {
  const m = p.quote.tokenMetadata;
  const buy = Number(m?.buyToken.buyTaxBps ?? 0);
  const sell = Number(m?.sellToken.sellTaxBps ?? 0);
  const parts = [
    ...(buy > 0
      ? [`${p.tokenOut.symbol} takes a ${buy / 100}% tax when bought`]
      : []),
    ...(sell > 0
      ? [`${p.tokenIn.symbol} takes a ${sell / 100}% tax when sold`]
      : []),
  ];
  return parts.length ? `${parts.join('; ')}.` : undefined;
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
