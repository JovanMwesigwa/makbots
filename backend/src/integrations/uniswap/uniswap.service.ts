import { Injectable } from '@nestjs/common';
import { isAddress, type Address } from 'viem';
import { fromUnits, parseUnits, significant } from '../amounts.js';
import { ToolInputError } from '../integration-tools.js';
import { SpendingService } from '../spending/spending.service.js';
import { AltanaChain, type Quote } from '../altana/altana.chain.js';
import {
  ALTANA_CHAINS,
  chainNamed,
  type AltanaChainInfo,
  type Token,
} from '../altana/altana-network.js';
import { AltanaWallets } from '../altana/altana.service.js';
import {
  tokenToAdd,
  tokensOn,
  type AltanaSettings,
  type TokenToAdd,
} from '../altana/altana-settings.js';
import {
  DEFAULT_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  UNISWAP,
  type UniswapDeployment,
} from './uniswap-network.js';

export type Trade = {
  chain: string;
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
  chain: AltanaChainInfo;
  settings: AltanaSettings;
  uniswap: UniswapDeployment;
  wallet: Address;
  tokenIn: Token;
  tokenOut: Token;
  amountIn: bigint;
  best: Quote;
  slippage: number;
  minOut: bigint;
}

/**
 * Swapping on Uniswap v3 with the user's Altana wallet. Before a swap the
 * agent can see the tokens it can trade and their balances, and a quote:
 * the price, its impact, the least it gets at its slippage, the network
 * fee, and whether it can make the swap at all. The swap runs the same
 * checks, then sells with the wallet's key, within its spending limit
 * and the wallet's caps. What's bought stays in the wallet.
 */
@Injectable()
export class UniswapService {
  constructor(
    private readonly wallets: AltanaWallets,
    private readonly chain: AltanaChain,
    private readonly spending: SpendingService,
  ) {}

  /** The tokens on a network: the ones the agent may sell (with what the wallet holds), and others it can buy. */
  async tokens(userId: string, agentId: string, chainKey: string) {
    const { wallet, settings } = await this.wallets.walletOf(userId);
    const { chain, uniswap } = this.network(chainKey, settings);
    const known = this.known(chain, uniswap, settings);
    const sellable = await this.wallets
      .keyFor(userId, chain.key)
      .then((key) => key.tokens)
      .catch((error: unknown) => {
        // No key yet: approving a swap makes one, for what the wallet allows.
        if (error instanceof ToolInputError) return tokensOn(settings, chain);
        throw error;
      });
    const held = await this.chain.balances(chain, wallet, known);
    const balance = (t: Token) =>
      `${fromUnits(held.tokens[t.address.toLowerCase()] ?? 0n, t.decimals)} ${t.symbol}`;
    const canSell = (t: Token) =>
      sellable.some((s) => same(s.address, t.address));
    return {
      chain: chain.name,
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
      this.ready(userId, agentId, priced),
    ]);
    const { chain, tokenIn, tokenOut, amountIn, best, slippage, minOut } =
      priced;
    return {
      chain: chain.name,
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
   * A swap to approve: every check a quote makes (refused with the reasons
   * if it can't be made), and what the user's card shows. The least to
   * receive is kept, so the swap never takes less than what was approved.
   */
  async review(userId: string, agentId: string, trade: Trade) {
    const priced = await this.price(userId, trade);
    const [ready, impact, fee, limit] = await Promise.all([
      this.ready(userId, agentId, priced),
      this.priceImpact(priced),
      this.networkFee(priced),
      this.spending.limitOf(userId, agentId, 'altana'),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was swapped.`,
      );
    const { chain, wallet, tokenIn, tokenOut, amountIn, best, minOut } = priced;
    const checkout: SwapCheckout = {
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet,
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
      ...(limit && { spendingLimit: `${limit} a payment` }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
      ...(ready.addToken && { addToken: ready.addToken }),
    };
    return {
      input: { trade, minOut: minOut.toString(), checkout },
      title: `Swap ${checkout.sell.amount} ${tokenIn.symbol} for ${tokenOut.symbol}`,
      detail: [
        `Sell: ${amount(amountIn, tokenIn)}`,
        `Get: about ${amount(best.amountOut, tokenOut)}`,
        `At least: ${checkout.minimumReceived}`,
        `On: ${chain.name}`,
      ].join('\n'),
    };
  }

  /**
   * Swaps with the wallet's key, after the same checks as a quote, at the
   * price now: never for less than `approvedMinOut` (what the user approved),
   * or nothing is swapped.
   */
  async swap(
    userId: string,
    agentId: string,
    trade: Trade,
    approvedMinOut?: bigint,
  ) {
    const priced = await this.price(userId, trade);
    const { key, problems } = await this.ready(userId, agentId, priced);
    if (!key && !problems.length)
      problems.push(
        "You can't spend from this wallet yet: the user lets you when they approve a swap with their passkey.",
      );
    if (!key || problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was swapped.`);
    const { chain, uniswap, tokenIn, tokenOut, amountIn, best } = priced;
    if (approvedMinOut !== undefined && best.amountOut < approvedMinOut)
      throw new ToolInputError(
        `The price moved: it would now get about ${amount(best.amountOut, tokenOut)}, under the ${amount(approvedMinOut, tokenOut)} approved. Nothing was swapped. Ask again for a new price.`,
      );
    const minOut =
      approvedMinOut !== undefined && approvedMinOut > priced.minOut
        ? approvedMinOut
        : priced.minOut;
    const impact = await this.priceImpact(priced);
    const result = await this.chain.swap(
      chain,
      key.session,
      key.privateKey,
      uniswap,
      {
        tokenIn,
        tokenOut,
        fee: best.fee,
        amountIn,
        minOut,
        recipient: key.wallet,
      },
    );
    return {
      chain: chain.name,
      sold: amount(amountIn, tokenIn),
      bought: `about ${amount(best.amountOut, tokenOut)}`,
      atLeast: amount(minOut, tokenOut),
      ...(impact !== undefined && { priceImpact: percent(impact) }),
      ...(result.transactionHash && {
        link: `${chain.explorer}/tx/${result.transactionHash}`,
      }),
      ...(result.status === 'PENDING' && {
        note: 'Sent, still being confirmed.',
      }),
    };
  }

  /** The tokens, the amount, Uniswap's best price, and the least to accept. */
  private async price(userId: string, trade: Trade): Promise<Priced> {
    const { wallet, settings } = await this.wallets.walletOf(userId);
    const { chain, uniswap } = this.network(trade.chain, settings);
    const [tokenIn, tokenOut] = await Promise.all([
      this.token(chain, uniswap, settings, trade.from),
      this.token(chain, uniswap, settings, trade.to),
    ]);
    if (same(tokenIn.address, tokenOut.address))
      throw new ToolInputError('That swaps a token for itself.');
    const amountIn = parseUnits(trade.amount, tokenIn.decimals);
    if (amountIn === 0n)
      throw new ToolInputError('The amount must be above 0.');
    const slippage = slippageBps(trade.maxSlippagePercent);
    const best = await this.chain.quote(
      chain,
      uniswap,
      tokenIn,
      tokenOut,
      amountIn,
    );
    if (!best || best.amountOut === 0n)
      throw new ToolInputError(
        `Uniswap has no pool for ${tokenIn.symbol} and ${tokenOut.symbol} on ${chain.name}.`,
      );
    const minOut = (best.amountOut * BigInt(10_000 - slippage)) / 10_000n;
    return {
      chain,
      settings,
      uniswap,
      wallet,
      tokenIn,
      tokenOut,
      amountIn,
      best,
      slippage,
      minOut,
    };
  }

  /**
   * Whether this agent can make the swap: a key on the network that may
   * call Uniswap and sell the token, enough of it in the wallet, and within
   * its spending limit. Every reason it can't, in words.
   */
  private async ready(userId: string, agentId: string, p: Priced) {
    const problems: string[] = [];
    // No key yet, or one that can't swap here (expired, made before swaps,
    // or for other networks): approving the swap makes it, with the
    // user's passkey. What it may sell is then what the wallet allows.
    let needsKey: 'new' | 'renew' | undefined;
    const key = await this.wallets
      .keyFor(userId, p.chain.key)
      .catch(async (error: unknown) => {
        if (!(error instanceof ToolInputError)) throw error;
        needsKey = (await this.wallets.hasKey(userId)) ? 'renew' : 'new';
        return undefined;
      });
    if (key && !key.canCall(p.uniswap.router)) needsKey = 'renew';
    // A token not added to the wallet yet (by its contract address): approving
    // adds it. One added after the key was made: renewing covers it.
    const addToken = tokenToAdd(p.settings, p.chain, p.tokenIn);
    if (
      key &&
      (addToken || !key.tokens.some((t) => same(t.address, p.tokenIn.address)))
    )
      needsKey = 'renew';
    const sellable =
      key && !needsKey ? key.tokens : tokensOn(p.settings, p.chain);
    if (!addToken && !sellable.some((t) => same(t.address, p.tokenIn.address)))
      problems.push(
        `On ${p.chain.name} you can sell: ${sellable.map((t) => t.symbol).join(', ') || 'nothing yet'}.`,
      );
    const [held, overLimit] = await Promise.all([
      this.chain.balances(p.chain, p.wallet, [p.tokenIn]),
      this.spending
        .check(userId, agentId, 'altana', p.tokenIn, p.amountIn)
        .then(() => undefined)
        .catch((error: unknown) => {
          if (!(error instanceof ToolInputError)) throw error;
          return error.message.replace(' Nothing was sent.', '');
        }),
    ]);
    const has = held.tokens[p.tokenIn.address.toLowerCase()] ?? 0n;
    if (has < p.amountIn)
      problems.push(
        `The wallet has only ${amount(has, p.tokenIn)} on ${p.chain.name}.`,
      );
    if (overLimit) problems.push(overLimit);
    return {
      key: needsKey ? undefined : key,
      problems,
      has,
      needsKey,
      addToken,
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
      p.chain,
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

  /** About what the swap costs in the network's coin, paid from the agent's fee allowance. */
  private async networkFee(p: Priced): Promise<string | undefined> {
    try {
      const gasPrice = await this.chain.gasPrice(p.chain);
      const wei = (p.best.gasEstimate + WALLET_GAS) * gasPrice;
      return `about ${significant(wei, p.chain.native.decimals)} ${p.chain.native.symbol}`;
    } catch {
      return undefined;
    }
  }

  /** A network the user turned on, where Uniswap runs. */
  private network(chainKey: string, settings: AltanaSettings) {
    const chain = chainNamed(chainKey);
    const uniswap = chain && UNISWAP[chain.key];
    const where = ALTANA_CHAINS.filter(
      (c) => UNISWAP[c.key] && settings.chains.includes(c.key),
    );
    if (!chain || !uniswap || !settings.chains.includes(chain.key))
      throw new ToolInputError(
        where.length
          ? `Uniswap runs on: ${where.map((c) => `${c.key} (${c.name})`).join(', ')}.`
          : 'Uniswap runs on Ethereum, Celo, BNB Chain and Base Sepolia, and none of them is turned on for this wallet. The user can turn one on in the Altana app.',
      );
    return { chain, uniswap };
  }

  /** USDC and USDT, the user's own tokens on the network, and its wrapped coin. */
  private known(
    chain: AltanaChainInfo,
    uniswap: UniswapDeployment,
    settings: AltanaSettings,
  ): Token[] {
    return [
      ...Object.values(chain.tokens).filter((t): t is Token => !!t),
      ...settings.customTokens.filter((t) => t.chain === chain.key),
      uniswap.wrappedNative,
    ];
  }

  /** A token on the network by symbol or address ("ETH" is the wrapped coin), or any token by address. */
  private async token(
    chain: AltanaChainInfo,
    uniswap: UniswapDeployment,
    settings: AltanaSettings,
    wanted: string,
  ): Promise<Token> {
    const w = wanted.trim().toLowerCase();
    const known = this.known(chain, uniswap, settings);
    const found = known.find(
      (t) =>
        t.symbol.toLowerCase() === w ||
        t.address.toLowerCase() === w ||
        (t === uniswap.wrappedNative &&
          chain.native.symbol.toLowerCase() === w),
    );
    if (found) return found;
    if (isAddress(wanted.trim(), { strict: false }))
      return this.chain.tokenInfo(chain, wanted.trim() as Address);
    throw new ToolInputError(
      `"${wanted}" isn't a token Uniswap knows here. Use ${known.map((t) => t.symbol).join(', ')}, or a token's contract address.`,
    );
  }
}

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
