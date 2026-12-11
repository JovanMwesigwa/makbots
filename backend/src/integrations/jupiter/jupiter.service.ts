import { Injectable } from '@nestjs/common';
import { fromUnits, significant, toUnits } from '../amounts.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import type { SwapOffer } from '../swaps/swap-sources.js';
import {
  cardNetwork,
  isSolanaAddress,
  SOLANA,
  SOLANA_USDC,
} from '../wallet/wallet-network.js';
import { Wallets } from '../wallet/wallet.client.js';
import {
  JupiterApi,
  type JupiterOrder,
  type JupiterToken,
} from './jupiter.api.js';

/** What the agent asks for: a swap on Solana, from the user's Privy wallet. */
export type JupiterTrade = {
  /** The token sold: a symbol (verified tokens) or mint address. */
  from: string;
  to: string;
  amount: string;
  /** Leave out for Jupiter's own estimate. */
  maxSlippagePercent?: number;
};

/** What the user's swap card shows (the client's SwapCheckout). */
export interface JupiterCheckout {
  walletApp: 'wallet';
  app: 'jupiter';
  chain: ReturnType<typeof cardNetwork>;
  wallet: string;
  sell: { symbol: string; amount: string };
  buy: { symbol: string; amount: string };
  minimumReceived: string;
  rate: string;
  maxSlippage: string;
  priceImpact?: string;
  highImpact?: boolean;
  fee?: string;
  networkFee?: string;
  /** A token Jupiter hasn't verified: said on the card. */
  warning?: string;
}

/** What a Jupiter swap waiting for approval stores. */
export interface JupiterSwapApproval {
  trade: JupiterTrade;
  /** The least to get, in the bought token's base units. */
  minOut: string;
  checkout: JupiterCheckout;
}

/** A token as a swap uses it. */
interface Coin {
  mint: string;
  symbol: string;
  decimals: number;
  verified: boolean;
}

interface Priced {
  wallet: string;
  tokenIn: Coin;
  tokenOut: Coin;
  amountIn: bigint;
  amountOut: bigint;
  minOut: bigint;
  order: JupiterOrder;
  /** Why it can't be made from the wallet now (too little, no SOL for the fee). */
  problems: string[];
}

/** Wrapped SOL's mint: Jupiter swaps the wallet's SOL itself with it. */
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

/** Known without asking Jupiter (fewer calls at its rate). */
const KNOWN: Coin[] = [
  { mint: SOL_MINT, symbol: 'SOL', decimals: 9, verified: true },
  { mint: SOLANA_USDC, symbol: 'USDC', decimals: 6, verified: true },
];

const MAX_SLIPPAGE_BPS = 500;
/** Price impact from which the card warns. */
const HIGH_IMPACT = 2;

/**
 * Swapping on Solana with Jupiter, from the user's Solana wallet in their
 * Privy app: Jupiter's routers compete for the price and it builds the
 * transaction; makbots signs it with the wallet and Jupiter sends it.
 * Jupiter's transaction enforces its least (otherAmountThreshold) on-chain,
 * and makbots makes it at least the least the user approved, or doesn't
 * swap. Tokens by symbol are Jupiter-verified ones only; any by mint, never
 * one Jupiter flags as suspicious.
 */
@Injectable()
export class Jupiter {
  constructor(
    private readonly api: JupiterApi,
    private readonly wallets: Wallets,
  ) {}

  /** Tokens matching a name, symbol or mint, most trusted first. */
  async search(query: string) {
    const q = query.trim();
    if (!q) throw new ToolInputError('Say what token to look for.');
    const found = await this.api.search(q);
    return {
      tokens: found
        .sort(
          (a, b) =>
            Number(!!b.isVerified) - Number(!!a.isVerified) ||
            (b.organicScore ?? 0) - (a.organicScore ?? 0),
        )
        .slice(0, 8)
        .map((t) => ({
          symbol: t.symbol,
          name: t.name,
          mint: t.id,
          verified: !!t.isVerified,
          ...(t.audit?.isSus && { suspicious: true }),
          ...(t.organicScore !== undefined && {
            organicScore: Math.round(t.organicScore),
          }),
          ...(t.usdPrice !== undefined && { usdPrice: t.usdPrice }),
          ...(t.liquidity !== undefined && {
            liquidityUsd: Math.round(t.liquidity),
          }),
        })),
      note: "Swap verified tokens by symbol; any other by its mint. Tokens marked suspicious can't be swapped.",
    };
  }

  /** Everything to check before swapping, without sending anything. */
  async quote(userId: string, trade: JupiterTrade) {
    const p = await this.price(userId, trade);
    return {
      chain: SOLANA.name,
      wallet: p.wallet,
      sell: amount(p.amountIn, p.tokenIn),
      get: `about ${amount(p.amountOut, p.tokenOut)}`,
      rate: rate(p),
      minimumReceived: amount(p.minOut, p.tokenOut),
      maxSlippage: slippageOf(p.order),
      ...(impactOf(p.order) && { priceImpact: impactOf(p.order) }),
      ...(feeOf(p.order) && { jupiterFee: feeOf(p.order) }),
      ...(networkFeeOf(p.order) && { networkFee: networkFeeOf(p.order) }),
      ...(warningOf(p) && { warning: warningOf(p) }),
      canSwap: p.problems.length === 0,
      ...(p.problems.length && { whyNot: p.problems }),
    };
  }

  /** Its price for find_best_swap. */
  async offer(userId: string, trade: JupiterTrade): Promise<SwapOffer> {
    const p = await this.price(userId, trade);
    return {
      amountOut: p.amountOut,
      tokenOut: {
        symbol: p.tokenOut.symbol,
        address: p.tokenOut.mint,
        decimals: p.tokenOut.decimals,
      },
      get: `about ${amount(p.amountOut, p.tokenOut)}`,
      minimumReceived: amount(p.minOut, p.tokenOut),
      ...(feeOf(p.order) && { fees: feeOf(p.order) }),
      ...(networkFeeOf(p.order) && { networkFee: networkFeeOf(p.order) }),
      ...(impactOf(p.order) && { priceImpact: impactOf(p.order) }),
      canSwap: p.problems.length === 0,
      ...(p.problems.length && { whyNot: p.problems }),
      wallet: 'Privy',
    };
  }

  /** The card to approve, and what's kept with it. Refused when it can't be made. */
  async review(userId: string, trade: JupiterTrade) {
    const p = await this.price(userId, trade);
    if (p.problems.length)
      throw new ToolInputError(`${p.problems.join(' ')} Nothing was asked.`);
    const impact = p.order.priceImpact;
    const checkout: JupiterCheckout = {
      walletApp: 'wallet',
      app: 'jupiter',
      chain: cardNetwork(SOLANA.key),
      wallet: p.wallet,
      sell: { symbol: p.tokenIn.symbol, amount: plain(p.amountIn, p.tokenIn) },
      buy: {
        symbol: p.tokenOut.symbol,
        amount: significant(p.amountOut, p.tokenOut.decimals, 6),
      },
      minimumReceived: amount(p.minOut, p.tokenOut),
      rate: rate(p),
      maxSlippage: slippageOf(p.order),
      ...(impactOf(p.order) && { priceImpact: impactOf(p.order) }),
      ...(impact !== undefined &&
        Math.abs(impact) >= HIGH_IMPACT && { highImpact: true }),
      ...(feeOf(p.order) && { fee: feeOf(p.order) }),
      ...(networkFeeOf(p.order) && { networkFee: networkFeeOf(p.order) }),
      ...(warningOf(p) && { warning: warningOf(p) }),
    };
    const approval: JupiterSwapApproval = {
      trade,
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
        `On: Solana, through Jupiter, from the Privy wallet`,
      ].join('\n'),
    };
  }

  /**
   * Swaps at Jupiter's price now, never for less than `approvedMinOut`: a
   * fresh order whose own least is at least that (asked for with a tighter
   * slippage when Jupiter's estimate is looser), signed by the wallet and
   * sent by Jupiter.
   */
  async swap(userId: string, trade: JupiterTrade, approvedMinOut: bigint) {
    let p = await this.price(userId, trade);
    if (p.problems.length)
      throw new ToolInputError(`${p.problems.join(' ')} Nothing was swapped.`);
    const moved = () =>
      new ToolInputError(
        `The price moved: it would now get about ${amount(p.amountOut, p.tokenOut)}, under the ${amount(approvedMinOut, p.tokenOut)} approved. Nothing was swapped. Ask again for a new price.`,
      );
    if (p.amountOut < approvedMinOut) throw moved();
    if (p.minOut < approvedMinOut) {
      // Jupiter's slippage is looser than what was approved: ask for an
      // order whose least is the approved one.
      const bps = Number(
        ((p.amountOut - approvedMinOut) * 10_000n) / p.amountOut,
      );
      if (bps < 1) throw moved();
      p = await this.price(userId, trade, bps);
      if (p.problems.length)
        throw new ToolInputError(
          `${p.problems.join(' ')} Nothing was swapped.`,
        );
      if (p.minOut < approvedMinOut) throw moved();
    }
    const signed = await this.wallets.signSolana(userId, p.order.transaction!);
    const result = await this.api.execute(signed, p.order.requestId);
    if (result.status !== 'Success')
      throw new IntegrationApiError(
        422,
        `The swap didn't go through on Solana (${executeError(result.code, result.error)}). Nothing was swapped. Ask again for a new price.`,
      );
    const sold = BigInt(result.totalInputAmount ?? p.amountIn);
    const got = result.totalOutputAmount
      ? BigInt(result.totalOutputAmount)
      : undefined;
    return {
      chain: SOLANA.name,
      sold: amount(sold, p.tokenIn),
      bought: got
        ? amount(got, p.tokenOut)
        : `about ${amount(p.amountOut, p.tokenOut)}`,
      atLeast: amount(approvedMinOut, p.tokenOut),
      ...(result.signature && {
        transaction: result.signature,
        link: `${SOLANA.explorer}/tx/${result.signature}`,
      }),
    };
  }

  /** The wallet, the tokens, the amount, and Jupiter's order now (with its transaction). */
  private async price(
    userId: string,
    trade: JupiterTrade,
    slippageBps = slippageOfTrade(trade.maxSlippagePercent),
  ): Promise<Priced> {
    const [{ address }, tokenIn, tokenOut] = await Promise.all([
      this.wallets.solanaWallet(userId),
      this.token(trade.from),
      this.token(trade.to),
    ]);
    if (tokenIn.mint === tokenOut.mint)
      throw new ToolInputError('That swaps a token for itself.');
    const amountIn = toUnits(String(trade.amount), tokenIn.decimals);
    const order = await this.api.order({
      inputMint: tokenIn.mint,
      outputMint: tokenOut.mint,
      amount: amountIn.toString(),
      taker: address,
      slippageBps,
    });
    const amountOut = BigInt(order.outAmount || '0');
    if (amountOut === 0n)
      throw new ToolInputError(
        `Jupiter has no route for ${tokenIn.symbol} to ${tokenOut.symbol} right now.`,
      );
    return {
      wallet: address,
      tokenIn,
      tokenOut,
      amountIn,
      amountOut,
      minOut: BigInt(order.otherAmountThreshold || '0'),
      order,
      problems: order.transaction ? [] : [orderProblem(order, tokenIn)],
    };
  }

  /** A token by symbol (SOL, USDC, or a Jupiter-verified one) or mint address. */
  private async token(wanted: string): Promise<Coin> {
    const w = String(wanted).trim();
    const known = KNOWN.find(
      (t) => t.symbol.toLowerCase() === w.toLowerCase() || t.mint === w,
    );
    if (known) return known;
    if (isSolanaAddress(w)) {
      const found = (await this.api.search(w)).find((t) => t.id === w);
      if (!found)
        throw new ToolInputError(`Jupiter doesn't know the token ${w}.`);
      return coin(found);
    }
    const matches = (await this.api.search(w)).filter(
      (t) => t.symbol.toLowerCase() === w.toLowerCase(),
    );
    const verified = matches
      .filter((t) => t.isVerified && !t.audit?.isSus)
      .sort((a, b) => (b.organicScore ?? 0) - (a.organicScore ?? 0));
    if (verified[0]) return coin(verified[0]);
    throw new ToolInputError(
      matches.length
        ? `No token called "${w}" is verified by Jupiter, and anyone can name a token that. If the user means a particular one, use its mint address (jupiter_search_tokens finds it).`
        : `Jupiter doesn't know a token called "${w}". jupiter_search_tokens finds tokens by name.`,
    );
  }
}

function coin(t: JupiterToken): Coin {
  if (t.audit?.isSus)
    throw new ToolInputError(
      `Jupiter flags ${t.symbol} (${t.id}) as suspicious, so it isn't swapped.`,
    );
  return {
    mint: t.id,
    symbol: t.symbol,
    decimals: t.decimals,
    verified: !!t.isVerified,
  };
}

/** Why Jupiter couldn't build the swap for the wallet (its order's errorCode). */
function orderProblem(order: JupiterOrder, tokenIn: Coin): string {
  const rfq = order.router === 'jupiterz';
  if (order.errorCode === 1)
    return `The wallet doesn't hold enough ${tokenIn.symbol} on Solana.`;
  if (order.errorCode === 2 && !rfq)
    return 'The wallet needs a little SOL on Solana to pay the network fee.';
  if (order.errorCode === 3 && !rfq)
    return "That's below the smallest swap Jupiter makes without SOL for the fee: the wallet needs a little SOL on Solana, or swap more.";
  return `Jupiter can't make this swap from the wallet right now${order.errorMessage ? ` (${order.errorMessage})` : ''}.`;
}

/** Jupiter's /execute codes, in words. */
function executeError(code: number, error?: string): string {
  if (code === -1005 || code === -2003)
    return 'its price expired before it landed';
  if (code === -1000 || code === -2000) return "it didn't land";
  if (code === -2004) return 'the market maker turned it down';
  return error || `Jupiter's code ${code}`;
}

/** Whole units with every decimal: "0.5". */
function plain(units: bigint, t: Coin) {
  return fromUnits(units, t.decimals);
}

/** "0.5 SOL", to 6 significant digits. */
function amount(units: bigint, t: Coin) {
  return `${significant(units, t.decimals, 6)} ${t.symbol}`;
}

function rate(p: Priced) {
  const perOne = (p.amountOut * 10n ** BigInt(p.tokenIn.decimals)) / p.amountIn;
  return `1 ${p.tokenIn.symbol} ≈ ${significant(perOne, p.tokenOut.decimals)} ${p.tokenOut.symbol}`;
}

function slippageOfTrade(percent?: number): number | undefined {
  if (percent === undefined || percent === null) return undefined;
  const bps = Math.round(Number(percent) * 100);
  if (!(bps > 0) || bps > MAX_SLIPPAGE_BPS)
    throw new ToolInputError('Slippage must be above 0% and at most 5%.');
  return bps;
}

/** The order's slippage: from its least when Jupiter didn't say. */
function slippageOf(order: JupiterOrder): string {
  if (order.slippageBps !== undefined) return `${order.slippageBps / 100}%`;
  const out = BigInt(order.outAmount || '0');
  const least = BigInt(order.otherAmountThreshold || '0');
  if (out === 0n) return 'Set by Jupiter';
  return `${Number(((out - least) * 10_000n) / out) / 100}%`;
}

function impactOf(order: JupiterOrder): string | undefined {
  if (order.priceImpact === undefined) return undefined;
  return `${Math.abs(order.priceImpact).toFixed(2)}%`;
}

function feeOf(order: JupiterOrder): string | undefined {
  return order.feeBps ? `${order.feeBps / 100}%` : undefined;
}

/** What the wallet pays the network, in SOL (none when Jupiter covers it). */
function networkFeeOf(order: JupiterOrder): string | undefined {
  if (order.gasless) return 'Paid by Jupiter';
  const lamports =
    (order.signatureFeeLamports ?? 0) + (order.prioritizationFeeLamports ?? 0);
  return lamports
    ? `about ${significant(BigInt(lamports), SOLANA.native.decimals)} SOL`
    : undefined;
}

/** A warning for a token Jupiter hasn't verified. */
function warningOf(p: Priced): string | undefined {
  const unverified = [p.tokenIn, p.tokenOut].filter((t) => !t.verified);
  return unverified.length
    ? `${unverified.map((t) => t.symbol).join(' and ')} ${unverified.length > 1 ? "aren't" : "isn't"} verified by Jupiter: anyone can make a token with any name. Check it's the one you mean.`
    : undefined;
}
