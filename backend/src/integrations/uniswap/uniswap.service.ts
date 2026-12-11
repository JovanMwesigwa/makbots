import { Injectable } from '@nestjs/common';
import { getAddress, isAddress } from 'viem';
import { fromUnits, parseUnits, significant } from '../amounts.js';
import { ToolInputError } from '../integration-tools.js';
import type { SwapOffer } from '../swaps/swap-sources.js';
import type { Token } from '../altana/altana-network.js';
import type { TokenToAdd } from '../altana/altana-settings.js';
import {
  DappWallets,
  type DappWallet,
  type WalletKind,
} from '../wallets/dapp-wallets.js';
import { swapCalls, UniswapChain, type Quote } from './uniswap.chain.js';
import {
  DEFAULT_SLIPPAGE_BPS,
  EXACT_INPUT_SINGLE,
  MAX_SLIPPAGE_BPS,
  UNISWAP,
  UNISWAP_DAPP,
  type UniswapDeployment,
} from './uniswap-network.js';

export type Trade = {
  chain: string;
  /** Which wallet, where both are on the network: "altana" or "privy". */
  wallet?: WalletKind;
  /** The token sold: a symbol or contract address. */
  from: string;
  /** The token bought. */
  to: string;
  /** How much of `from`. */
  amount: string;
  /** The most the price may move against it, in percent (1 unless given). */
  maxSlippagePercent?: number;
};

/** What the user's approval card shows for a swap (the approval's input). */
export interface SwapCheckout {
  /** The wallet integration it's paid from (the card shows its name and logo). */
  walletApp: string;
  chain: { key: string; name: string; family: string; mainnet: boolean };
  /** The wallet it's paid from, and where what's bought goes. */
  wallet: string;
  sell: { symbol: string; amount: string };
  /** About this much, at the price when asked. */
  buy: { symbol: string; amount: string };
  minimumReceived: string;
  /** What the wallet keeps of the token sold. */
  balanceAfter: string;
  rate: string;
  priceImpact?: string;
  highImpact?: boolean;
  maxSlippage: string;
  poolFee: string;
  networkFee?: string;
  spendingLimit?: string;
  /** Approving also makes the wallet's key with the passkey (none yet, or renewed). */
  needsKey?: 'new' | 'renew';
  /** A token to sell not added to the wallet yet: approving adds it first. */
  addToken?: TokenToAdd;
}

/** What a swap waiting for approval stores: the trade, and the least it may get. */
export interface SwapApproval {
  trade: Trade;
  /** In the bought token's units. */
  minOut: string;
  checkout: SwapCheckout;
}

/** Gas beyond the swap itself: the wallet's batch and the router's approval. */
const WALLET_GAS = 150_000n;
/** A price impact worth pointing out before swapping, in basis points. */
const HIGH_IMPACT_BPS = 300n;

/** A swap worked out: the network, the tokens, the amount and Uniswap's best price. */
interface Priced {
  wallet: DappWallet;
  uniswap: UniswapDeployment;
  tokenIn: Token;
  tokenOut: Token;
  amountIn: bigint;
  best: Quote;
  slippage: number;
  minOut: bigint;
}

/**
 * Swapping on Uniswap v3 from any of the user's wallets (Altana, Privy)
 * on a network where both are. Before a swap the agent can see the tokens
 * it can trade and their balances, and a quote: the price, its impact,
 * the least it gets at its slippage, the network fee, and whether it can
 * make the swap at all. The swap runs the same checks, then sells from
 * the wallet (on Altana, within its spending limit and the wallet's
 * caps). What's bought stays in the wallet.
 */
@Injectable()
export class UniswapService {
  constructor(
    private readonly wallets: DappWallets,
    private readonly chain: UniswapChain,
  ) {}

  /** The tokens on a network: the ones the agent may sell (with what the wallet holds), and others it can buy. */
  async tokens(userId: string, chainKey: string, wanted?: WalletKind) {
    const { wallet } = await this.network(userId, chainKey, wanted);
    const known = knownOf(wallet);
    const [sellable, held] = await Promise.all([
      wallet.usable(),
      wallet.balances(known),
    ]);
    const balance = (t: Token) =>
      `${fromUnits(held[t.address.toLowerCase()] ?? 0n, t.decimals)} ${t.symbol}`;
    const canSell = (t: Token) =>
      sellable.some((s) => same(s.address, t.address));
    return {
      chain: wallet.chain.name,
      wallet: wallet.name,
      youCanSell: known.filter(canSell).map((t) => ({
        symbol: t.symbol,
        address: t.address,
        walletHolds: balance(t),
      })),
      youCanBuy: known.map((t) => ({ symbol: t.symbol, address: t.address })),
      otherTokens:
        'Any token with a Uniswap pool can be bought by its contract address.',
    };
  }

  /** Everything to know before swapping, without sending anything. */
  async quote(userId: string, agentId: string, trade: Trade) {
    const priced = await this.price(userId, trade);
    const [impact, fee, ready] = await Promise.all([
      this.priceImpact(priced),
      this.networkFee(priced),
      this.ready(agentId, priced),
    ]);
    const { tokenIn, tokenOut, amountIn, best, slippage, minOut } = priced;
    return {
      chain: priced.wallet.chain.name,
      wallet: priced.wallet.name,
      sell: amount(amountIn, tokenIn),
      get: `about ${amount(best.amountOut, tokenOut)}`,
      rate: rate(amountIn, tokenIn, best.amountOut, tokenOut),
      ...(impact !== undefined && {
        priceImpact: percent(impact),
        ...(impact >= HIGH_IMPACT_BPS && {
          warning:
            'The price impact is high: this pool is thin for that amount. Tell the user before swapping, or swap less.',
        }),
      }),
      poolFee: `${best.fee / 10_000}%`,
      maxSlippage: percent(BigInt(slippage)),
      minimumReceived: amount(minOut, tokenOut),
      ...(fee && { networkFee: fee }),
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
   * user's wallet on the network, or the better of the two where both
   * are, with which one to say when swapping.
   */
  async offer(
    userId: string,
    agentId: string,
    trade: Trade,
  ): Promise<SwapOffer> {
    const kinds = await this.wallets.on(userId, trade.chain, UNISWAP_DAPP);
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
    trade: Trade,
  ): Promise<SwapOffer> {
    const priced = await this.price(userId, trade);
    const [impact, fee, ready] = await Promise.all([
      this.priceImpact(priced),
      this.networkFee(priced),
      this.ready(agentId, priced),
    ]);
    const { tokenOut, best, minOut } = priced;
    return {
      wallet: priced.wallet.name,
      amountOut: best.amountOut,
      tokenOut,
      get: `about ${amount(best.amountOut, tokenOut)}`,
      minimumReceived: amount(minOut, tokenOut),
      fees: `${best.fee / 10_000}% pool fee, included`,
      ...(fee && { networkFee: fee }),
      ...(impact !== undefined && { priceImpact: percent(impact) }),
      canSwap: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
    };
  }

  /**
   * A swap to approve: every check a quote makes (refused with the reasons
   * if it can't be made), and what the user's card shows. The least to
   * receive is kept, so the swap never takes less than what was approved.
   */
  async review(userId: string, agentId: string, trade: Trade) {
    const priced = await this.price(userId, trade);
    const [ready, impact, fee, limit] = await Promise.all([
      this.ready(agentId, priced),
      this.priceImpact(priced),
      this.networkFee(priced),
      priced.wallet.limit(agentId),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was swapped.`,
      );
    const { wallet, tokenIn, tokenOut, amountIn, best, minOut } = priced;
    const { chain } = wallet;
    const checkout: SwapCheckout = {
      walletApp: wallet.walletApp,
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet: wallet.address,
      sell: {
        symbol: tokenIn.symbol,
        amount: fromUnits(amountIn, tokenIn.decimals),
      },
      buy: {
        symbol: tokenOut.symbol,
        amount: significant(best.amountOut, tokenOut.decimals, 6),
      },
      minimumReceived: amount(minOut, tokenOut),
      balanceAfter: amount(ready.has - amountIn, tokenIn),
      rate: rate(amountIn, tokenIn, best.amountOut, tokenOut),
      ...(impact !== undefined && {
        priceImpact: percent(impact),
        highImpact: impact >= HIGH_IMPACT_BPS,
      }),
      maxSlippage: percent(BigInt(priced.slippage)),
      poolFee: `${best.fee / 10_000}%`,
      ...(fee && { networkFee: fee }),
      ...(limit && { spendingLimit: limit }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
      ...(ready.addToken && { addToken: ready.addToken }),
    };
    return {
      // The wallet it was checked with, swapped from the same one.
      input: {
        trade: { ...trade, wallet: wallet.kind },
        minOut: minOut.toString(),
        checkout,
      },
      title: `Swap ${checkout.sell.amount} ${tokenIn.symbol} for ${tokenOut.symbol}`,
      detail: [
        `Sell: ${amount(amountIn, tokenIn)}`,
        `Get: about ${amount(best.amountOut, tokenOut)}`,
        `At least: ${checkout.minimumReceived}`,
        `On: ${chain.name}`,
        `From: the ${wallet.name} wallet`,
      ].join('\n'),
    };
  }

  /**
   * Swaps from the wallet, after the same checks as a quote, at the price
   * now: never for less than `approvedMinOut` (what the user approved), or
   * nothing is swapped.
   */
  async swap(
    userId: string,
    agentId: string,
    trade: Trade,
    approvedMinOut?: bigint,
  ) {
    const priced = await this.price(userId, trade);
    const { problems } = await this.ready(agentId, priced);
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was swapped.`);
    const { wallet, uniswap, tokenIn, tokenOut, amountIn, best } = priced;
    if (approvedMinOut !== undefined && best.amountOut < approvedMinOut)
      throw new ToolInputError(
        `The price moved: it would now get about ${amount(best.amountOut, tokenOut)}, under the ${amount(approvedMinOut, tokenOut)} approved. Nothing was swapped. Ask again for a new price.`,
      );
    const minOut =
      approvedMinOut !== undefined && approvedMinOut > priced.minOut
        ? approvedMinOut
        : priced.minOut;
    const impact = await this.priceImpact(priced);
    const result = await wallet.send(
      agentId,
      swapCalls(
        uniswap,
        {
          tokenIn,
          tokenOut,
          fee: best.fee,
          amountIn,
          minOut,
          recipient: wallet.address,
        },
        amount(amountIn, tokenIn),
      ),
      [{ to: uniswap.router, signature: EXACT_INPUT_SINGLE }],
    );
    return {
      chain: wallet.chain.name,
      sold: amount(amountIn, tokenIn),
      bought: `about ${amount(best.amountOut, tokenOut)}`,
      atLeast: amount(minOut, tokenOut),
      ...(impact !== undefined && { priceImpact: percent(impact) }),
      ...(result.hash && {
        link: `${wallet.chain.explorer}/tx/${result.hash}`,
      }),
      ...(result.pending && { note: 'Sent, still being confirmed.' }),
    };
  }

  /** The tokens, the amount, Uniswap's best price, and the least to accept. */
  private async price(userId: string, trade: Trade): Promise<Priced> {
    const { wallet, uniswap } = await this.network(
      userId,
      trade.chain,
      trade.wallet,
    );
    const [tokenIn, tokenOut] = await Promise.all([
      this.token(wallet, uniswap, trade.from),
      this.token(wallet, uniswap, trade.to),
    ]);
    if (same(tokenIn.address, tokenOut.address))
      throw new ToolInputError('That swaps a token for itself.');
    const amountIn = parseUnits(trade.amount, tokenIn.decimals);
    if (amountIn === 0n)
      throw new ToolInputError('The amount must be above 0.');
    const slippage = slippageBps(trade.maxSlippagePercent);
    const best = await this.chain.quote(
      wallet.client,
      uniswap,
      tokenIn,
      tokenOut,
      amountIn,
    );
    if (!best || best.amountOut === 0n)
      throw new ToolInputError(
        `Uniswap has no pool for ${tokenIn.symbol} and ${tokenOut.symbol} on ${wallet.chain.name}.`,
      );
    const minOut = (best.amountOut * BigInt(10_000 - slippage)) / 10_000n;
    return {
      wallet,
      uniswap,
      tokenIn,
      tokenOut,
      amountIn,
      best,
      slippage,
      minOut,
    };
  }

  /**
   * Whether this agent can make the swap: the wallet's say (on Altana, a
   * key that may call Uniswap and sell the token, within its spending
   * limit), and enough of it in the wallet. Every reason it can't, in words.
   */
  private async ready(agentId: string, p: Priced) {
    const [wallet, has] = await Promise.all([
      p.wallet.ready(agentId, {
        spends: { token: p.tokenIn, units: p.amountIn },
        tokens: [p.tokenIn],
        contracts: [{ to: p.uniswap.router, signature: EXACT_INPUT_SINGLE }],
        addable: true,
      }),
      p.wallet.balance(p.tokenIn),
    ]);
    const problems: string[] = [];
    if (has < p.amountIn)
      problems.push(
        `The wallet has only ${amount(has, p.tokenIn)} on ${p.wallet.chain.name}.`,
      );
    problems.push(...wallet.problems);
    return {
      problems,
      has,
      needsKey: wallet.needsKey,
      addToken: wallet.addToken as TokenToAdd | undefined,
    };
  }

  /**
   * How far below the pool's current price this swap goes, in basis
   * points: its price against a swap a thousandth its size, in the same
   * pool (the pool's fee cancels out). Undefined when too small to tell.
   */
  private async priceImpact(p: Priced): Promise<bigint | undefined> {
    const small = p.amountIn / 1000n;
    if (small === 0n) return undefined;
    const spot = await this.chain.quoteAt(
      p.wallet.client,
      p.uniswap,
      p.tokenIn,
      p.tokenOut,
      small,
      p.best.fee,
    );
    if (!spot || spot.amountOut === 0n) return undefined;
    const bps =
      10_000n -
      (p.best.amountOut * small * 10_000n) / (spot.amountOut * p.amountIn);
    return bps > 0n ? bps : 0n;
  }

  /** About what the swap costs in the network's coin. */
  private networkFee(p: Priced): Promise<string | undefined> {
    return p.wallet.networkFee(p.best.gasEstimate + WALLET_GAS);
  }

  /** The user's wallet on a network where Uniswap runs, and Uniswap there. */
  private async network(userId: string, chainKey: string, wanted?: WalletKind) {
    const wallet = await this.wallets.pick(
      userId,
      chainKey,
      UNISWAP_DAPP,
      wanted,
    );
    return { wallet, uniswap: UNISWAP[wallet.chain.key]! };
  }

  /** A token on the network by symbol or address ("ETH" is the wrapped coin), or any token by address. */
  private async token(
    wallet: DappWallet,
    uniswap: UniswapDeployment,
    wanted: string,
  ): Promise<Token> {
    const w = wanted.trim().toLowerCase();
    const known = knownOf(wallet);
    const found = known.find(
      (t) =>
        t.symbol.toLowerCase() === w ||
        t.address.toLowerCase() === w ||
        (same(t.address, uniswap.wrappedNative.address) &&
          wallet.chain.native.toLowerCase() === w),
    );
    if (found) return found;
    if (isAddress(wanted.trim(), { strict: false }))
      return wallet.tokenInfo(getAddress(wanted.trim()));
    throw new ToolInputError(
      `"${wanted}" isn't a token Uniswap knows here. Use ${known.map((t) => t.symbol).join(', ')}, or a token's contract address.`,
    );
  }
}

/** The wallet's known tokens on the network, each once (USDC, USDT, its own, the wrapped coin). */
const knownOf = (wallet: DappWallet) =>
  wallet.known.filter(
    (t, i) => wallet.known.findIndex((k) => same(k.address, t.address)) === i,
  );

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "0.0004683 WETH": to 6 significant digits, cut (never more than it is). */
const amount = (units: bigint, token: Token) =>
  `${significant(units, token.decimals, 6)} ${token.symbol}`;

/** "1 USDC ≈ 0.0005 WETH". */
function rate(amountIn: bigint, tokenIn: Token, out: bigint, tokenOut: Token) {
  const perOne = (out * 10n ** BigInt(tokenIn.decimals)) / amountIn;
  return `1 ${tokenIn.symbol} ≈ ${significant(perOne, tokenOut.decimals)} ${tokenOut.symbol}`;
}

/** Basis points as a percent: 125n → "1.25%". */
const percent = (bps: bigint) => `${Number(bps) / 100}%`;

/** The agent's slippage (1% unless it says), never above 5%. */
function slippageBps(percent?: number) {
  if (percent === undefined) return DEFAULT_SLIPPAGE_BPS;
  const bps = Math.round(percent * 100);
  if (!(bps > 0) || bps > MAX_SLIPPAGE_BPS)
    throw new ToolInputError('Slippage must be above 0% and at most 5%.');
  return bps;
}
