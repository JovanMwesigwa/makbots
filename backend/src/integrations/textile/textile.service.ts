import { Injectable } from '@nestjs/common';
import {
  decodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { fromUnits, parseUnits, significant } from '../amounts.js';
import { ToolInputError } from '../integration-tools.js';
import { SpendingService } from '../spending/spending.service.js';
import { AltanaChain } from '../altana/altana.chain.js';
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
  EXECUTE,
  EXECUTE_BATCH,
  FILL,
  TEXTILE,
  type TextileDeployment,
} from './textile-network.js';
import {
  TextileApi,
  type TextileNoQuote,
  type TextilePair,
} from './textile.api.js';

export type FxTrade = {
  chain: string;
  /** The token sold: a symbol or contract address. */
  from: string;
  /** The token bought. */
  to: string;
  /** How much of `from`, fee included. */
  amount: string;
  /** How far the firm price may come in under the one approved, in percent. */
  maxSlippagePercent?: number;
};

/** What the user's checkout card shows for a Textile swap (the client's SwapCheckout, from Textile). */
export interface FxCheckout {
  app: 'textile';
  chain: { key: string; name: string; family: string; mainnet: boolean };
  wallet: string;
  sell: { symbol: string; amount: string };
  /** About this much, at the price when asked. */
  buy: { symbol: string; amount: string };
  minimumReceived: string;
  balanceAfter: string;
  rate: string;
  maxSlippage: string;
  /** Textile's fee, already in the price. */
  fee: string;
  networkFee?: string;
  spendingLimit?: string;
  needsKey?: 'new' | 'renew';
  addToken?: TokenToAdd;
}

/** What a swap waiting for approval stores: the trade, and the least it may get. */
export interface FxApproval {
  trade: FxTrade;
  /** In the bought token's units. */
  minOut: string;
  checkout: FxCheckout;
}

/** Gas for the swap: the wallet's batch, the approval, and settling the order. */
const TEXTILE_GAS = 350_000n;
const DEFAULT_SLIPPAGE_BPS = 100;
const MAX_SLIPPAGE_BPS = 500;

/** A swap worked out: the network, the tokens, the amount and Textile's price. */
interface Priced {
  chain: AltanaChainInfo;
  settings: AltanaSettings;
  textile: TextileDeployment;
  wallet: Address;
  tokenIn: Token;
  tokenOut: Token;
  amountIn: bigint;
  /** What leaves the wallet (the sale and the fee: never more than amountIn). */
  takerPays: bigint;
  amountOut: bigint;
  fee: bigint;
  slippage: number;
  minOut: bigint;
}

/**
 * Swapping stablecoins across currencies on Textile FX (cNGN, IDRX, wBRL…
 * for USDT, USDC) with the user's Altana wallet. Prices come from market
 * makers (RFQ): an indicative one to ask the user, and a firm one, signed
 * for the wallet, when the swap runs; never under the least the user
 * approved. Textile's transactions are checked before they're sent: the
 * token sold, its settlement contract, and the amount.
 */
@Injectable()
export class TextileService {
  /** Token symbols and decimals read from their contracts, by chain and address. */
  private readonly tokenCache = new Map<string, Token>();

  constructor(
    private readonly wallets: AltanaWallets,
    private readonly chain: AltanaChain,
    private readonly api: TextileApi,
    private readonly spending: SpendingService,
  ) {}

  /** The pairs Textile trades on a network, with the least and most it takes, and what the wallet holds. */
  async pairs(userId: string, agentId: string, chainKey: string) {
    const { wallet, settings } = await this.wallets.walletOf(userId);
    const { chain } = this.network(chainKey, settings);
    const pairs = await this.api.pairs(chain.chainId);
    const tokens = await this.tokensOf(chain, settings, pairs);
    const of = (address: string) => tokens.get(address.toLowerCase())!;
    const held = await this.chain.balances(chain, wallet, [...tokens.values()]);
    const sellable = await this.sellable(userId, chain, settings);
    const holds = (t: Token) =>
      `${fromUnits(held.tokens[t.address.toLowerCase()] ?? 0n, t.decimals)} ${t.symbol}`;
    return {
      chain: chain.name,
      pairs: pairs.map((p) => {
        const sell = of(p.sellToken);
        const buy = of(p.buyToken);
        return {
          sell: sell.symbol,
          sellAddress: sell.address,
          buy: buy.symbol,
          buyAddress: buy.address,
          least: amount(BigInt(p.minSellAmount), sell),
          most: amount(BigInt(p.maxSellAmount), sell),
        };
      }),
      wallet: [...tokens.values()]
        .filter((t) => (held.tokens[t.address.toLowerCase()] ?? 0n) > 0n)
        .map((t) => ({
          token: t.symbol,
          address: t.address,
          holds: holds(t),
          youMaySell: sellable.some((s) => same(s.address, t.address)),
        })),
      note: "Prices come from Textile's market makers and include its fee. A token you may not sell yet is added when the user approves the swap.",
    };
  }

  /** Everything to know before swapping, without sending anything. */
  async quote(userId: string, agentId: string, trade: FxTrade) {
    const priced = await this.price(userId, trade);
    const [fee, ready] = await Promise.all([
      this.networkFee(priced),
      this.ready(userId, agentId, priced),
    ]);
    const { chain, tokenIn, tokenOut, takerPays, amountOut, minOut } = priced;
    return {
      chain: chain.name,
      sell: amount(takerPays, tokenIn),
      get: `about ${amount(amountOut, tokenOut)}`,
      rate: rate(takerPays, tokenIn, amountOut, tokenOut),
      textileFee: `${amount(priced.fee, tokenIn)}, included`,
      maxSlippage: percent(BigInt(priced.slippage)),
      minimumReceived: amount(minOut, tokenOut),
      ...(fee && { networkFee: fee }),
      canSwap: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
      ...(ready.needsKey &&
        !ready.problems.length && {
          passkey:
            "The user approves the swap with their passkey, which also sets up the wallet's key: nothing else to set up. Just ask for the swap.",
        }),
      note: 'The price is fixed when the swap runs, from the makers then: never under the minimum received.',
    };
  }

  /** A swap to approve: every check a quote makes (refused with the reasons), and the user's card. */
  async review(userId: string, agentId: string, trade: FxTrade) {
    const priced = await this.price(userId, trade);
    const [ready, fee, limit] = await Promise.all([
      this.ready(userId, agentId, priced),
      this.networkFee(priced),
      this.spending.limitOf(userId, agentId, 'altana'),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was swapped.`,
      );
    const { chain, wallet, tokenIn, tokenOut, takerPays, amountOut, minOut } =
      priced;
    const checkout: FxCheckout = {
      app: 'textile',
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet,
      sell: {
        symbol: tokenIn.symbol,
        amount: fromUnits(takerPays, tokenIn.decimals),
      },
      buy: {
        symbol: tokenOut.symbol,
        amount: significant(amountOut, tokenOut.decimals, 6),
      },
      minimumReceived: amount(minOut, tokenOut),
      balanceAfter: amount(ready.has - takerPays, tokenIn),
      rate: rate(takerPays, tokenIn, amountOut, tokenOut),
      maxSlippage: percent(BigInt(priced.slippage)),
      fee: `${amount(priced.fee, tokenIn)}, included`,
      ...(fee && { networkFee: fee }),
      ...(limit && { spendingLimit: `${limit} a payment` }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
      ...(ready.addToken && { addToken: ready.addToken }),
    };
    return {
      input: { trade, minOut: minOut.toString(), checkout },
      title: `Swap ${checkout.sell.amount} ${tokenIn.symbol} for ${tokenOut.symbol}`,
      detail: [
        `Sell: ${amount(takerPays, tokenIn)}`,
        `Get: about ${amount(amountOut, tokenOut)}`,
        `At least: ${checkout.minimumReceived}`,
        `On: ${chain.name}, with Textile`,
      ].join('\n'),
    };
  }

  /**
   * Swaps with the wallet's key: a firm quote from the makers now, bound
   * to the wallet, never for less than `approvedMinOut`, its transactions
   * checked, then sent as one batch, and reported to Textile.
   */
  async swap(
    userId: string,
    agentId: string,
    trade: FxTrade,
    approvedMinOut: bigint,
  ) {
    const priced = await this.price(userId, trade);
    const { key, problems } = await this.ready(userId, agentId, priced);
    if (!key && !problems.length)
      problems.push(
        "You can't spend from this wallet yet: the user lets you when they approve a swap with their passkey.",
      );
    if (!key || problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was swapped.`);
    const { chain, textile, tokenIn, tokenOut, amountIn } = priced;
    if (!this.api.configured(chain.mainnet))
      throw new ToolInputError(
        `Textile swaps aren't available on ${chain.name} yet. Nothing was swapped.`,
      );
    const firm = await this.api.request(chain.mainnet, {
      chainId: chain.chainId,
      sellToken: tokenIn.address,
      buyToken: tokenOut.address,
      sellAmount: amountIn.toString(),
      taker: key.wallet,
    });
    if (firm.status !== 'quoted')
      throw new ToolInputError(
        `${noQuote(firm, tokenIn, tokenOut, chain)} Nothing was swapped.`,
      );
    const bought = BigInt(firm.quote.buyAmount);
    const pays = BigInt(firm.quote.takerPays);
    if (bought < approvedMinOut)
      throw new ToolInputError(
        `The price moved: it would now get ${amount(bought, tokenOut)}, under the ${amount(approvedMinOut, tokenOut)} approved. Nothing was swapped. Ask again for a new price.`,
      );
    const calls = checked(firm, {
      chain,
      textile,
      wallet: key.wallet,
      tokenIn,
      most: amountIn,
    });
    for (const call of calls)
      if (!key.canCall(call.to, call.signature))
        throw new ToolInputError(
          "The wallet's key doesn't cover this swap: the user renews it with their passkey (show them altana_show_limits). Nothing was swapped.",
        );
    const result = await this.chain.sendCalls(
      chain,
      key.session,
      key.privateKey,
      calls.map(({ to, data }) => ({ to, data })),
    );
    if (result.transactionHash)
      await this.api
        .submit(
          chain.mainnet,
          firm.rfqId,
          firm.claimToken,
          result.transactionHash,
        )
        .catch(() => undefined);
    return {
      chain: chain.name,
      sold: amount(pays, tokenIn),
      bought: amount(bought, tokenOut),
      ...(result.transactionHash && {
        link: `${chain.explorer}/tx/${result.transactionHash}`,
      }),
      ...(result.status === 'PENDING' && {
        note: 'Sent, still being confirmed.',
      }),
    };
  }

  /** The tokens, the amount, Textile's price now, and the least to accept. */
  private async price(userId: string, trade: FxTrade): Promise<Priced> {
    const { wallet, settings } = await this.wallets.walletOf(userId);
    const { chain, textile } = this.network(trade.chain, settings);
    const pairs = await this.api.pairs(chain.chainId);
    const tokens = await this.tokensOf(chain, settings, pairs);
    const [tokenIn, tokenOut] = await Promise.all([
      this.token(chain, tokens, trade.from),
      this.token(chain, tokens, trade.to),
    ]);
    if (same(tokenIn.address, tokenOut.address))
      throw new ToolInputError('That swaps a token for itself.');
    const pair = pairs.find(
      (p) =>
        same(p.sellToken, tokenIn.address) &&
        same(p.buyToken, tokenOut.address),
    );
    if (!pair)
      throw new ToolInputError(
        `Textile doesn't trade ${tokenIn.symbol} for ${tokenOut.symbol} on ${chain.name}. Its pairs there: ${pairNames(pairs, tokens)}.`,
      );
    const amountIn = parseUnits(trade.amount, tokenIn.decimals);
    if (amountIn === 0n)
      throw new ToolInputError('The amount must be above 0.');
    if (amountIn < BigInt(pair.minSellAmount))
      throw new ToolInputError(
        `The least Textile swaps is ${amount(BigInt(pair.minSellAmount), tokenIn)}.`,
      );
    const slippage = slippageBps(trade.maxSlippagePercent);
    const price = await this.api.preview({
      chainId: chain.chainId,
      sellToken: tokenIn.address,
      buyToken: tokenOut.address,
      sellAmount: amountIn.toString(),
    });
    if ('status' in price && price.status === 'no_quote')
      throw new ToolInputError(noQuote(price, tokenIn, tokenOut, chain));
    if (!('buyAmount' in price))
      throw new ToolInputError(
        `Textile has no price for ${tokenIn.symbol} for ${tokenOut.symbol} right now.`,
      );
    const amountOut = BigInt(price.buyAmount);
    return {
      chain,
      settings,
      textile,
      wallet,
      tokenIn,
      tokenOut,
      amountIn,
      takerPays: BigInt(price.takerPays),
      amountOut,
      fee: BigInt(price.feeAmount),
      slippage,
      minOut: (amountOut * BigInt(10_000 - slippage)) / 10_000n,
    };
  }

  /**
   * Whether this agent can make the swap: a key on the network that may
   * settle on Textile and sell the token, enough of it in the wallet, and
   * within its spending limit. Every reason it can't, in words.
   */
  private async ready(userId: string, agentId: string, p: Priced) {
    const problems: string[] = [];
    let needsKey: 'new' | 'renew' | undefined;
    const key = await this.wallets
      .keyFor(userId, p.chain.key)
      .catch(async (error: unknown) => {
        if (!(error instanceof ToolInputError)) throw error;
        needsKey = (await this.wallets.hasKey(userId)) ? 'renew' : 'new';
        return undefined;
      });
    if (key && !key.canCall(p.textile.reactor, EXECUTE)) needsKey = 'renew';
    // A token not added to the wallet yet: approving adds it. One added
    // after the key was made: renewing covers it.
    const addToken = tokenToAdd(p.settings, p.chain, p.tokenIn);
    if (
      key &&
      (addToken || !key.tokens.some((t) => same(t.address, p.tokenIn.address)))
    )
      needsKey = 'renew';
    if (!this.api.configured(p.chain.mainnet))
      problems.push(`Textile swaps aren't available on ${p.chain.name} yet.`);
    const [held, overLimit] = await Promise.all([
      this.chain.balances(p.chain, p.wallet, [p.tokenIn]),
      this.spending
        .check(userId, agentId, 'altana', p.tokenIn, p.takerPays)
        .then(() => undefined)
        .catch((error: unknown) => {
          if (!(error instanceof ToolInputError)) throw error;
          return error.message.replace(' Nothing was sent.', '');
        }),
    ]);
    const has = held.tokens[p.tokenIn.address.toLowerCase()] ?? 0n;
    if (has < p.takerPays)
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

  /** What the wallet's key may sell on the network (what the wallet allows, with no key yet). */
  private async sellable(
    userId: string,
    chain: AltanaChainInfo,
    settings: AltanaSettings,
  ): Promise<Token[]> {
    return this.wallets
      .keyFor(userId, chain.key)
      .then((key) => key.tokens)
      .catch((error: unknown) => {
        if (error instanceof ToolInputError) return tokensOn(settings, chain);
        throw error;
      });
  }

  private async networkFee(p: Priced): Promise<string | undefined> {
    try {
      const gasPrice = await this.chain.gasPrice(p.chain);
      return `about ${significant(TEXTILE_GAS * gasPrice, p.chain.native.decimals)} ${p.chain.native.symbol}`;
    } catch {
      return undefined;
    }
  }

  /** A network the user turned on, where Textile settles. */
  private network(chainKey: string, settings: AltanaSettings) {
    const chain = chainNamed(chainKey);
    const textile = chain && TEXTILE[chain.key];
    const where = ALTANA_CHAINS.filter(
      (c) => TEXTILE[c.key] && settings.chains.includes(c.key),
    );
    if (!chain || !textile || !settings.chains.includes(chain.key))
      throw new ToolInputError(
        where.length
          ? `Textile runs on: ${where.map((c) => `${c.key} (${c.name})`).join(', ')}.`
          : 'Textile runs on Celo, BNB Chain, Ethereum, BNB Chain testnet and Base Sepolia, and none of them is turned on for this wallet. The user can turn one on in the Altana app.',
      );
    return { chain, textile };
  }

  /** Every token of Textile's pairs and the wallet's own on the network, by address. */
  private async tokensOf(
    chain: AltanaChainInfo,
    settings: AltanaSettings,
    pairs: TextilePair[],
  ): Promise<Map<string, Token>> {
    const tokens = new Map<string, Token>();
    for (const t of [
      ...Object.values(chain.tokens).filter((t): t is Token => !!t),
      ...tokensOn(settings, chain),
    ])
      tokens.set(t.address.toLowerCase(), t);
    const unknown = [
      ...new Set(
        pairs
          .flatMap((p) => [p.sellToken, p.buyToken])
          .map((a) => a.toLowerCase()),
      ),
    ].filter((a) => !tokens.has(a));
    const read = await Promise.all(
      unknown.map((a) => this.tokenInfo(chain, a).catch(() => null)),
    );
    for (const t of read) if (t) tokens.set(t.address.toLowerCase(), t);
    return tokens;
  }

  private async tokenInfo(chain: AltanaChainInfo, address: string) {
    const id = `${chain.key}:${address.toLowerCase()}`;
    const cached = this.tokenCache.get(id);
    if (cached) return cached;
    const token = await this.chain.tokenInfo(chain, getAddress(address));
    this.tokenCache.set(id, token);
    return token;
  }

  /** A token by symbol or address among those known here, or any token by address. */
  private async token(
    chain: AltanaChainInfo,
    tokens: Map<string, Token>,
    wanted: string,
  ): Promise<Token> {
    const w = wanted.trim().toLowerCase();
    const found =
      tokens.get(w) ??
      [...tokens.values()].find((t) => t.symbol.toLowerCase() === w);
    if (found) return found;
    if (isAddress(wanted.trim(), { strict: false }))
      return this.tokenInfo(chain, wanted.trim());
    throw new ToolInputError(
      `"${wanted}" isn't a token Textile knows on ${chain.name}. Use ${[...tokens.values()].map((t) => t.symbol).join(', ')}, or a token's contract address.`,
    );
  }
}

/**
 * Textile's transactions for a firm quote, checked before they're sent:
 * bound to this wallet, on this network, an approval of the token sold
 * to the quote's settlement contract for no more than the most to sell,
 * and that contract's settlement call (one Textile deploys), with no coin.
 * Anything else is refused: nothing is sent.
 */
function checked(
  firm: Extract<
    Awaited<ReturnType<TextileApi['request']>>,
    { status: 'quoted' }
  >,
  want: {
    chain: AltanaChainInfo;
    textile: TextileDeployment;
    wallet: Address;
    tokenIn: Token;
    most: bigint;
  },
): { to: Address; data: Hex; signature: string }[] {
  const refuse = (): never => {
    throw new ToolInputError(
      "Textile's quote didn't match the swap approved. Nothing was swapped.",
    );
  };
  const { quote, transactions } = firm;
  const spender = quote.spender ?? quote.reactor;
  const settles: Record<string, string[]> = {
    [want.textile.reactor.toLowerCase()]: [EXECUTE, EXECUTE_BATCH],
    ...(want.textile.vaultExecutor && {
      [want.textile.vaultExecutor.toLowerCase()]: [FILL],
    }),
  };
  const allowed = settles[spender.toLowerCase()];
  const { approval, swap } = transactions;
  if (
    !allowed ||
    !swap ||
    !same(quote.taker, want.wallet) ||
    BigInt(quote.takerPays) > want.most ||
    new Date(quote.expiresAt).getTime() <= Date.now()
  )
    refuse();
  for (const tx of [approval, swap!])
    if (tx.chainId !== want.chain.chainId || BigInt(tx.value || '0') !== 0n)
      refuse();
  if (!same(approval.to, want.tokenIn.address) || !same(swap!.to, spender))
    refuse();
  let approved: readonly unknown[] = [];
  try {
    const decoded = decodeFunctionData({
      abi: erc20Abi,
      data: approval.data as Hex,
    });
    if (decoded.functionName !== 'approve') refuse();
    approved = decoded.args ?? [];
  } catch {
    refuse();
  }
  const [to, units] = approved as [string, bigint];
  if (!same(to, spender) || units > want.most) refuse();
  const selector = swap!.data.slice(0, 10).toLowerCase();
  const signature = allowed!.find((s) => toFunctionSelector(s) === selector);
  if (!signature) refuse();
  return [
    {
      to: getAddress(approval.to),
      data: approval.data as Hex,
      signature: 'approve(address,uint256)',
    },
    {
      to: getAddress(swap!.to),
      data: swap!.data as Hex,
      signature: signature!,
    },
  ];
}

/** Why there's no price, in words. */
function noQuote(
  no: TextileNoQuote,
  tokenIn: Token,
  tokenOut: Token,
  chain: AltanaChainInfo,
) {
  const pair = `${tokenIn.symbol} for ${tokenOut.symbol} on ${chain.name}`;
  if (no.availableSellAmount && BigInt(no.availableSellAmount) > 0n)
    return `Textile's makers can only take ${amount(BigInt(no.availableSellAmount), tokenIn)} of ${pair} right now: swap that much or less.`;
  if (no.reason === 'no_makers_online')
    return `No Textile market maker is quoting ${pair} right now. Try again later.`;
  return `Textile has no price for ${pair} at that size right now. Try a different amount, or later.`;
}

function pairNames(pairs: TextilePair[], tokens: Map<string, Token>) {
  const name = (a: string) => tokens.get(a.toLowerCase())?.symbol ?? a;
  return [
    ...new Set(pairs.map((p) => `${name(p.sellToken)} → ${name(p.buyToken)}`)),
  ].join(', ');
}

function slippageBps(percent?: number) {
  if (percent === undefined) return DEFAULT_SLIPPAGE_BPS;
  const bps = Math.round(percent * 100);
  if (!(bps > 0) || bps > MAX_SLIPPAGE_BPS)
    throw new ToolInputError('Slippage must be above 0% and at most 5%.');
  return bps;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "1450.66 cNGN": to 6 significant digits, cut. */
const amount = (units: bigint, token: Token) =>
  `${significant(units, token.decimals, 6)} ${token.symbol}`;

/** "1 USDT ≈ 1450.66 cNGN". */
function rate(amountIn: bigint, tokenIn: Token, out: bigint, tokenOut: Token) {
  const perOne = (out * 10n ** BigInt(tokenIn.decimals)) / amountIn;
  return `1 ${tokenIn.symbol} ≈ ${significant(perOne, tokenOut.decimals)} ${tokenOut.symbol}`;
}

/** Basis points as a percent: 100n → "1%". */
const percent = (bps: bigint) => `${Number(bps) / 100}%`;
