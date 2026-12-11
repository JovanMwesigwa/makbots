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
import type { SwapOffer } from '../swaps/swap-sources.js';
import type { Token } from '../altana/altana-network.js';
import type { TokenToAdd } from '../altana/altana-settings.js';
import {
  DappWallets,
  type DappChain,
  type DappWallet,
  type WalletKind,
} from '../wallets/dapp-wallets.js';
import {
  EXECUTE,
  EXECUTE_BATCH,
  FILL,
  TEXTILE,
  TEXTILE_DAPP,
  type TextileDeployment,
} from './textile-network.js';
import {
  TextileApi,
  type TextileNoQuote,
  type TextilePair,
} from './textile.api.js';

export type FxTrade = {
  chain: string;
  /** Which wallet, where both are on the network: "altana" or "privy". */
  wallet?: WalletKind;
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
  /** The wallet integration it's paid from (the card shows its name and logo). */
  walletApp: string;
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
  wallet: DappWallet;
  textile: TextileDeployment;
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
 * for USDT, USDC) from any of the user's wallets on a network Textile
 * settles on (Altana, Privy). Prices come from market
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
    private readonly wallets: DappWallets,
    private readonly api: TextileApi,
  ) {}

  /** The pairs Textile trades on a network, with the least and most it takes, and what the wallet holds. */
  async pairs(userId: string, chainKey: string, wanted?: WalletKind) {
    const { wallet } = await this.network(userId, chainKey, wanted);
    const { chain } = wallet;
    const pairs = await this.api.pairs(chain.chainId);
    const tokens = await this.tokensOf(wallet, pairs);
    const of = (address: string) => tokens.get(address.toLowerCase())!;
    const [held, sellable] = await Promise.all([
      wallet.balances([...tokens.values()]),
      wallet.usable(),
    ]);
    const holds = (t: Token) =>
      `${fromUnits(held[t.address.toLowerCase()] ?? 0n, t.decimals)} ${t.symbol}`;
    return {
      chain: chain.name,
      fromWallet: wallet.name,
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
        .filter((t) => (held[t.address.toLowerCase()] ?? 0n) > 0n)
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
      this.ready(agentId, priced),
    ]);
    const { tokenIn, tokenOut, takerPays, amountOut, minOut } = priced;
    return {
      chain: priced.wallet.chain.name,
      wallet: priced.wallet.name,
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

  /**
   * Its price for find_best_swap, to compare with other apps': from the
   * user's wallet on the network, or the better of the two where both
   * are, with which one to say when swapping.
   */
  async offer(
    userId: string,
    agentId: string,
    trade: FxTrade,
  ): Promise<SwapOffer> {
    const kinds = await this.wallets.on(userId, trade.chain, TEXTILE_DAPP);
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
    trade: FxTrade,
  ): Promise<SwapOffer> {
    const priced = await this.price(userId, trade);
    const [fee, ready] = await Promise.all([
      this.networkFee(priced),
      this.ready(agentId, priced),
    ]);
    const { tokenIn, tokenOut, amountOut, minOut } = priced;
    return {
      wallet: priced.wallet.name,
      amountOut,
      tokenOut,
      get: `about ${amount(amountOut, tokenOut)}`,
      minimumReceived: amount(minOut, tokenOut),
      fees: `${amount(priced.fee, tokenIn)}, included`,
      ...(fee && { networkFee: fee }),
      canSwap: ready.problems.length === 0,
      ...(ready.problems.length && { whyNot: ready.problems }),
    };
  }

  /** A swap to approve: every check a quote makes (refused with the reasons), and the user's card. */
  async review(userId: string, agentId: string, trade: FxTrade) {
    const priced = await this.price(userId, trade);
    const [ready, fee, limit] = await Promise.all([
      this.ready(agentId, priced),
      this.networkFee(priced),
      priced.wallet.limit(agentId),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was swapped.`,
      );
    const { wallet, tokenIn, tokenOut, takerPays, amountOut, minOut } = priced;
    const { chain } = wallet;
    const checkout: FxCheckout = {
      walletApp: wallet.walletApp,
      app: 'textile',
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet: wallet.address,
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
        `Sell: ${amount(takerPays, tokenIn)}`,
        `Get: about ${amount(amountOut, tokenOut)}`,
        `At least: ${checkout.minimumReceived}`,
        `On: ${chain.name}, with Textile`,
        `From: the ${wallet.name} wallet`,
      ].join('\n'),
    };
  }

  /**
   * Swaps from the wallet: a firm quote from the makers now, bound to the
   * wallet, never for less than `approvedMinOut`, its transactions
   * checked, then sent, and reported to Textile.
   */
  async swap(
    userId: string,
    agentId: string,
    trade: FxTrade,
    approvedMinOut: bigint,
  ) {
    const priced = await this.price(userId, trade);
    const { problems } = await this.ready(agentId, priced);
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was swapped.`);
    const { wallet, textile, tokenIn, tokenOut, amountIn } = priced;
    const { chain } = wallet;
    if (!this.api.configured(chain.mainnet))
      throw new ToolInputError(
        `Textile swaps aren't available on ${chain.name} yet. Nothing was swapped.`,
      );
    const firm = await this.api.request(chain.mainnet, {
      chainId: chain.chainId,
      sellToken: tokenIn.address,
      buyToken: tokenOut.address,
      sellAmount: amountIn.toString(),
      taker: wallet.address,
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
      wallet: wallet.address,
      tokenIn,
      most: amountIn,
    });
    const what = amount(pays, tokenIn);
    const result = await wallet.send(
      agentId,
      calls.map(({ to, data }, i) => ({
        to,
        data,
        step: i ? `swapping ${what}` : `approving ${what} for Textile`,
      })),
      calls,
    );
    if (result.hash)
      await this.api
        .submit(chain.mainnet, firm.rfqId, firm.claimToken, result.hash)
        .catch(() => undefined);
    return {
      chain: chain.name,
      sold: what,
      bought: amount(bought, tokenOut),
      ...(result.hash && { link: `${chain.explorer}/tx/${result.hash}` }),
      ...(result.pending && { note: 'Sent, still being confirmed.' }),
    };
  }

  /** The tokens, the amount, Textile's price now, and the least to accept. */
  private async price(userId: string, trade: FxTrade): Promise<Priced> {
    const { wallet, textile } = await this.network(
      userId,
      trade.chain,
      trade.wallet,
    );
    const { chain } = wallet;
    const pairs = await this.api.pairs(chain.chainId);
    const tokens = await this.tokensOf(wallet, pairs);
    const [tokenIn, tokenOut] = await Promise.all([
      this.token(wallet, tokens, trade.from),
      this.token(wallet, tokens, trade.to),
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
      wallet,
      textile,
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
   * Whether this agent can make the swap: the wallet's say (on Altana, a
   * key that may settle on Textile and sell the token, within its spending
   * limit), Textile open there, and enough of the token in the wallet.
   * Every reason it can't, in words.
   */
  private async ready(agentId: string, p: Priced) {
    const { chain } = p.wallet;
    const [wallet, has] = await Promise.all([
      p.wallet.ready(agentId, {
        spends: { token: p.tokenIn, units: p.takerPays },
        tokens: [p.tokenIn],
        contracts: [{ to: p.textile.reactor, signature: EXECUTE }],
        addable: true,
      }),
      p.wallet.balance(p.tokenIn),
    ]);
    const problems: string[] = [];
    if (!this.api.configured(chain.mainnet))
      problems.push(`Textile swaps aren't available on ${chain.name} yet.`);
    if (has < p.takerPays)
      problems.push(
        `The wallet has only ${amount(has, p.tokenIn)} on ${chain.name}.`,
      );
    problems.push(...wallet.problems);
    return {
      problems,
      has,
      needsKey: wallet.needsKey,
      addToken: wallet.addToken as TokenToAdd | undefined,
    };
  }

  /** About what the swap costs in the network's coin. */
  private networkFee(p: Priced): Promise<string | undefined> {
    return p.wallet.networkFee(TEXTILE_GAS);
  }

  /** The user's wallet on a network where Textile settles, and Textile there. */
  private async network(userId: string, chainKey: string, wanted?: WalletKind) {
    const wallet = await this.wallets.pick(
      userId,
      chainKey,
      TEXTILE_DAPP,
      wanted,
    );
    return { wallet, textile: TEXTILE[wallet.chain.key]! };
  }

  /** Every token of Textile's pairs and the wallet's own on the network, by address. */
  private async tokensOf(
    wallet: DappWallet,
    pairs: TextilePair[],
  ): Promise<Map<string, Token>> {
    const tokens = new Map<string, Token>();
    for (const t of wallet.known) tokens.set(t.address.toLowerCase(), t);
    const unknown = [
      ...new Set(
        pairs
          .flatMap((p) => [p.sellToken, p.buyToken])
          .map((a) => a.toLowerCase()),
      ),
    ].filter((a) => !tokens.has(a));
    const read = await Promise.all(
      unknown.map((a) => this.tokenInfo(wallet, a).catch(() => null)),
    );
    for (const t of read) if (t) tokens.set(t.address.toLowerCase(), t);
    return tokens;
  }

  private async tokenInfo(wallet: DappWallet, address: string) {
    const id = `${wallet.chain.key}:${address.toLowerCase()}`;
    const cached = this.tokenCache.get(id);
    if (cached) return cached;
    const token = await wallet.tokenInfo(getAddress(address));
    this.tokenCache.set(id, token);
    return token;
  }

  /** A token by symbol or address among those known here, or any token by address. */
  private async token(
    wallet: DappWallet,
    tokens: Map<string, Token>,
    wanted: string,
  ): Promise<Token> {
    const w = wanted.trim().toLowerCase();
    const found =
      tokens.get(w) ??
      [...tokens.values()].find((t) => t.symbol.toLowerCase() === w);
    if (found) return found;
    if (isAddress(wanted.trim(), { strict: false }))
      return this.tokenInfo(wallet, wanted.trim());
    throw new ToolInputError(
      `"${wanted}" isn't a token Textile knows on ${wallet.chain.name}. Use ${[...tokens.values()].map((t) => t.symbol).join(', ')}, or a token's contract address.`,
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
    chain: DappChain;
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
  chain: { name: string },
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
