import { Injectable } from '@nestjs/common';
import { encodeFunctionData, erc20Abi, getAddress, isAddress } from 'viem';
import { fromUnits, significant, toUnits } from '../amounts.js';
import type { Token } from '../altana/altana-network.js';
import { ToolInputError } from '../integration-tools.js';
import { EvmChains } from '../wallet/evm-chains.js';
import { walletNetworkNamed } from '../wallet/wallet-network.js';
import { Wallets } from '../wallet/wallet.client.js';
import {
  DappWallets,
  amount,
  isNative,
  type Dapp,
  type DappWallet,
} from '../wallets/dapp-wallets.js';
import { CowApi, type CowOrder, type CowQuote } from './cow.api.js';
import {
  CANCELLATION_TYPES,
  COW_APP_DATA,
  COW_APP_DATA_HASH,
  COW_CHAINS,
  COW_NATIVE,
  COW_VAULT_RELAYER,
  DEFAULT_LIMIT_HOURS,
  DEFAULT_SLIPPAGE_BPS,
  MARKET_SECONDS,
  MAX_LIMIT_HOURS,
  MAX_SLIPPAGE_BPS,
  ORDER_TYPES,
  cowDomain,
  cowOrderLink,
} from './cow-network.js';

/** An order to sell a token for another: at the market, or at a price or better (a limit order). */
export type CowOrderInput = {
  chain: string;
  /** The token sold: a symbol or contract address. */
  from: string;
  /** The token bought. */
  to: string;
  amount: string;
  /** A limit order: the least to get for 1 of the token sold, in the token bought (e.g. "2500" USDC a WETH). */
  limitPrice?: string;
  /** How long a limit order stays open, in hours (a week if not given). */
  expiresInHours?: number;
  /** A market order: how far under the price now it may fill, in percent. */
  maxSlippagePercent?: number;
};

/** What the user's order card shows (the client's SwapCheckout, with `order`). */
export interface CowOrderCheckout {
  walletApp: 'wallet';
  app: 'cow';
  chain: { key: string; name: string; family: string; mainnet: boolean };
  wallet: string;
  sell: { symbol: string; amount: string };
  /** At least this, or more if the price is better. */
  buy: { symbol: string; amount: string };
  minimumReceived: string;
  balanceAfter: string;
  rate: string;
  maxSlippage?: string;
  fee?: string;
  networkFee?: string;
  warning?: string;
  order: {
    kind: 'market' | 'limit';
    /** "in 7 days", "in 30 minutes". */
    expires: string;
    /** The price now, to compare: "1 WETH ≈ 2,400 USDC". */
    marketRate: string;
  };
}

/** What an order waiting for approval stores. */
export interface CowOrderApproval {
  order: CowOrderInput;
  /** The least to get, in the bought token's units: the order's buyAmount. */
  minOut: string;
  /** How long it stays open once placed, in seconds. */
  validFor: number;
  checkout: CowOrderCheckout;
}

interface Priced {
  wallet: DappWallet;
  tokenIn: Token;
  tokenOut: Token;
  amountIn: bigint;
  quote: CowQuote;
  /** What the amount gets at the market now, after the network's cost. */
  marketOut: bigint;
  /** The order's buyAmount: the least it fills for. */
  minOut: bigint;
  kind: 'market' | 'limit';
  slippage?: number;
  validFor: number;
}

/** CoW, for the wallet layer: the Privy wallet's networks it runs on (Altana's smart wallets sign differently). */
const COW: Dapp = {
  name: 'CoW Protocol',
  runs: 'CoW Protocol orders run',
  networks: { altana: [], privy: COW_CHAINS },
};

/**
 * Orders on CoW Protocol from the user's Privy wallet: market and limit
 * orders, signed (EIP-712, no gas) and filled by CoW's solvers at the
 * price or better, whatever is better going to the wallet. An order sells
 * exactly the amount approved, for at least the least approved, to the
 * wallet itself; makbots approves the token to CoW's vault relayer for no
 * more than the wallet's open orders need. Nothing is placed without the
 * user's approval; cancelling needs none (it only stops an order).
 */
@Injectable()
export class Cow {
  constructor(
    private readonly wallets: DappWallets,
    private readonly privy: Wallets,
    private readonly evm: EvmChains,
    private readonly api: CowApi,
  ) {}

  /** The price now, and what an order would be, without placing anything. */
  async quote(userId: string, input: CowOrderInput) {
    const p = await this.price(userId, input);
    const has = await p.wallet.balance(p.tokenIn);
    const problems = has < p.amountIn ? [this.short(p, has)] : [];
    const cost = networkCost(p);
    return {
      chain: p.wallet.chain.name,
      sell: amount(p.amountIn, p.tokenIn),
      marketGets: `about ${amount(p.marketOut, p.tokenOut)}`,
      marketRate: rateOf(p.marketOut, p),
      ...(cost && { networkCost: `${cost}, paid out of the trade` }),
      ...(p.quote.protocolFeeBps && {
        cowFee: `${Number(p.quote.protocolFeeBps) / 100}% of the trade`,
      }),
      order: {
        kind: p.kind,
        atLeast: amount(p.minOut, p.tokenOut),
        rate: rateOf(p.minOut, p),
        expires: inWords(p.validFor),
        ...(p.kind === 'limit' && { fillsNow: p.minOut <= p.marketOut }),
      },
      ...(tooSmall(p) && { warning: tooSmall(p) }),
      canPlace: problems.length === 0,
      ...(problems.length && { whyNot: problems }),
    };
  }

  /** An order to approve: every check a quote makes, and the card. */
  async review(userId: string, input: CowOrderInput) {
    const p = await this.price(userId, input);
    const has = await p.wallet.balance(p.tokenIn);
    if (has < p.amountIn)
      throw new ToolInputError(`${this.short(p, has)} Nothing was placed.`);
    const { chain } = p.wallet;
    const cost = networkCost(p);
    const warning = tooSmall(p);
    const checkout: CowOrderCheckout = {
      walletApp: 'wallet',
      app: 'cow',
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
        amount: significant(p.minOut, p.tokenOut.decimals, 6),
      },
      minimumReceived: amount(p.minOut, p.tokenOut),
      balanceAfter: amount(has - p.amountIn, p.tokenIn),
      rate: rateOf(p.minOut, p),
      ...(p.slippage !== undefined && { maxSlippage: `${p.slippage / 100}%` }),
      ...(p.quote.protocolFeeBps && {
        fee: `${Number(p.quote.protocolFeeBps) / 100}%`,
      }),
      ...(cost && { networkFee: `${cost}, out of the trade` }),
      ...(warning && { warning }),
      order: {
        kind: p.kind,
        expires: inWords(p.validFor),
        marketRate: rateOf(p.marketOut, p),
      },
    };
    const approval: CowOrderApproval = {
      order: input,
      minOut: p.minOut.toString(),
      validFor: p.validFor,
      checkout,
    };
    const what =
      p.kind === 'limit'
        ? `Limit order: sell ${checkout.sell.amount} ${p.tokenIn.symbol} for at least ${checkout.minimumReceived}`
        : `Sell ${checkout.sell.amount} ${p.tokenIn.symbol} for ${p.tokenOut.symbol}`;
    return {
      input: approval,
      title: what,
      detail: [
        `Sell: ${amount(p.amountIn, p.tokenIn)}`,
        `For at least: ${checkout.minimumReceived} (${checkout.rate})`,
        `Price now: ${checkout.order.marketRate}`,
        `Open for: ${checkout.order.expires}`,
        `On: ${chain.name}, through CoW Protocol, from the Privy wallet`,
      ].join('\n'),
    };
  }

  /**
   * Places an approved order: exactly the amount sold, for at least the
   * least approved, to the wallet, open for as long as approved. First the
   * token is approved to CoW's vault relayer if the wallet's open orders
   * need more than it may take now (that one is a transaction).
   */
  async place(userId: string, agentId: string, approved: CowOrderApproval) {
    const wallet = await this.wallets.pick(
      userId,
      approved.order.chain,
      COW,
      'privy',
    );
    const [tokenIn, tokenOut] = await Promise.all([
      findToken(wallet, approved.order.from),
      findToken(wallet, approved.order.to),
    ]);
    const amountIn = toUnits(approved.order.amount, tokenIn.decimals);
    const minOut = BigInt(approved.minOut);
    const has = await wallet.balance(tokenIn);
    if (has < amountIn)
      throw new ToolInputError(
        `The wallet has only ${amount(has, tokenIn)} on ${wallet.chain.name} now. Nothing was placed.`,
      );
    const network = walletNetworkNamed(wallet.chain.key)!;
    const chain = wallet.chain.key;
    // What its open orders of this token still need, with this one.
    const open = await this.api.orders(chain, wallet.address, 100);
    const needed = open
      .filter((o) => o.status === 'open' && same(o.sellToken, tokenIn.address))
      .reduce(
        (sum, o) => sum + BigInt(o.sellAmount) - BigInt(o.executedSellAmount),
        amountIn,
      );
    const allowed = await this.evm.allowance(
      network,
      getAddress(tokenIn.address),
      wallet.address,
      COW_VAULT_RELAYER,
    );
    if (allowed < needed)
      await wallet.send(
        agentId,
        [
          {
            to: getAddress(tokenIn.address),
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [COW_VAULT_RELAYER, needed],
            }),
            step: `letting CoW Protocol take ${amount(needed, tokenIn)} for open orders`,
          },
        ],
        [],
      );
    const validTo = Math.floor(Date.now() / 1000) + approved.validFor;
    const order = {
      sellToken: getAddress(tokenIn.address),
      buyToken: isNative(tokenOut) ? COW_NATIVE : getAddress(tokenOut.address),
      receiver: wallet.address,
      sellAmount: amountIn.toString(),
      buyAmount: minOut.toString(),
      validTo,
      appData: COW_APP_DATA_HASH,
      feeAmount: '0',
      kind: 'sell',
      partiallyFillable: false,
      sellTokenBalance: 'erc20',
      buyTokenBalance: 'erc20',
    } as const;
    const signature = await this.privy.signTypedData(userId, {
      domain: cowDomain(wallet.chain.chainId),
      types: { EIP712Domain: DOMAIN_TYPE, ...ORDER_TYPES },
      primaryType: 'Order',
      message: order,
    });
    // CoW checks the signature is the wallet's (`from`).
    const uid = await this.api.place(chain, {
      ...order,
      appData: COW_APP_DATA,
      appDataHash: COW_APP_DATA_HASH,
      signingScheme: 'eip712',
      signature,
      from: wallet.address,
    });
    const link = cowOrderLink(chain, uid);
    return {
      /** What the agent is told. */
      placed: {
        chain: wallet.chain.name,
        sell: amount(amountIn, tokenIn),
        atLeast: amount(minOut, tokenOut),
        expires: new Date(validTo * 1000).toISOString(),
        orderId: uid,
        link,
      },
      /** What's tracked until it closes (TradeOrdersService). */
      track: {
        chain,
        externalId: uid,
        kind: approved.order.limitPrice !== undefined ? 'limit' : 'market',
        sellToken: order.sellToken,
        sellSymbol: tokenIn.symbol,
        sellDecimals: tokenIn.decimals,
        sellAmount: order.sellAmount,
        buyToken: order.buyToken,
        buySymbol: tokenOut.symbol,
        buyDecimals: tokenOut.decimals,
        buyAmount: order.buyAmount,
        link,
        expiresAt: new Date(validTo * 1000),
      },
    };
  }

  /** The wallet's recent orders on a network, or on every network CoW runs on that the wallet's on. */
  async orders(userId: string, chain?: string) {
    const chains = chain
      ? [chain]
      : (await this.wallets.chains('privy', userId, COW)).map((c) => c.key);
    const lists = await Promise.all(
      chains.map(async (key) => {
        const wallet = await this.wallets.pick(userId, key, COW, 'privy');
        const orders = await this.api.orders(key, wallet.address);
        const tokens = new Map<string, Promise<Token>>();
        const tokenAt = (address: string) => {
          const k = address.toLowerCase();
          if (!tokens.has(k))
            tokens.set(
              k,
              k === COW_NATIVE.toLowerCase() && wallet.nativeOut
                ? Promise.resolve(wallet.nativeOut)
                : // Unreadable: its raw units, by its address.
                  findToken(wallet, address).catch(() => ({
                    symbol: `units of ${address.slice(0, 6)}…`,
                    address: address as `0x${string}`,
                    decimals: 0,
                  })),
            );
          return tokens.get(k)!;
        };
        return Promise.all(
          orders.map(async (o) =>
            describe(
              o,
              wallet,
              await tokenAt(o.sellToken),
              await tokenAt(o.buyToken),
              key,
            ),
          ),
        );
      }),
    );
    const all = lists.flat();
    return all.length
      ? { orders: all }
      : {
          orders: [],
          note: 'No CoW Protocol orders from the Privy wallet yet.',
        };
  }

  /** Cancels one of the wallet's open orders (a signed cancellation, no gas): best effort, as CoW says. */
  async cancel(userId: string, chain: string, orderId: string) {
    const wallet = await this.wallets.pick(userId, chain, COW, 'privy');
    if (!/^0x[0-9a-fA-F]{112}$/.test(orderId))
      throw new ToolInputError("That isn't a CoW Protocol order id.");
    const order = await this.api.order(chain, orderId);
    if (!same(order.owner, wallet.address))
      throw new ToolInputError("That order isn't from the user's wallet.");
    if (order.status !== 'open')
      throw new ToolInputError(
        `That order is ${order.status}: there's nothing to cancel.`,
      );
    const signature = await this.privy.signTypedData(userId, {
      domain: cowDomain(wallet.chain.chainId),
      types: { EIP712Domain: DOMAIN_TYPE, ...CANCELLATION_TYPES },
      primaryType: 'OrderCancellations',
      message: { orderUids: [orderId] },
    });
    await this.api.cancel(chain, {
      orderUids: [orderId],
      signature,
      signingScheme: 'eip712',
    });
    return {
      cancelled: orderId,
      link: cowOrderLink(chain, orderId),
      note: 'Cancelled, unless a solver was already filling it.',
    };
  }

  /** The wallet, the tokens, CoW's price now, and the order: at the market, or at the limit price. */
  private async price(userId: string, input: CowOrderInput): Promise<Priced> {
    const wallet = await this.wallets.pick(userId, input.chain, COW, 'privy');
    const [tokenIn, tokenOut] = await Promise.all([
      findToken(wallet, input.from),
      findToken(wallet, input.to),
    ]);
    if (same(tokenIn.address, tokenOut.address))
      throw new ToolInputError('That swaps a token for itself.');
    if (isNative(tokenIn))
      throw new ToolInputError(
        `CoW Protocol orders sell tokens, not ${tokenIn.symbol} itself: sell ${wallet.known.find((t) => t.symbol.startsWith('W'))?.symbol ?? 'a token'} instead.`,
      );
    const amountIn = toUnits(input.amount, tokenIn.decimals);
    if (
      input.limitPrice !== undefined &&
      input.maxSlippagePercent !== undefined
    )
      throw new ToolInputError(
        'A limit order has its own price: give limitPrice or maxSlippagePercent, not both.',
      );
    const limit = input.limitPrice !== undefined;
    const validFor = limit ? hours(input.expiresInHours) : MARKET_SECONDS;
    const quote = await this.api.quote(input.chain, {
      sellToken: tokenIn.address,
      buyToken: isNative(tokenOut) ? COW_NATIVE : tokenOut.address,
      receiver: wallet.address,
      from: wallet.address,
      kind: 'sell',
      sellAmountBeforeFee: amountIn.toString(),
      appData: COW_APP_DATA,
      appDataHash: COW_APP_DATA_HASH,
      validFor,
      priceQuality: 'verified',
      signingScheme: 'eip712',
    });
    const marketOut = BigInt(quote.quote.buyAmount);
    if (marketOut === 0n)
      throw new ToolInputError(
        `CoW Protocol has no price for ${tokenIn.symbol} to ${tokenOut.symbol} on ${wallet.chain.name} right now.`,
      );
    let minOut: bigint;
    let slippage: number | undefined;
    if (limit) {
      let perOne: bigint;
      try {
        perOne = toUnits(input.limitPrice!, tokenOut.decimals);
      } catch {
        throw new ToolInputError(
          'limitPrice must be a plain number above 0, e.g. "2500".',
        );
      }
      minOut = (amountIn * perOne) / 10n ** BigInt(tokenIn.decimals);
      if (minOut === 0n)
        throw new ToolInputError('That limit price gets nothing: raise it.');
    } else {
      slippage = slippageBps(input.maxSlippagePercent);
      minOut = (marketOut * BigInt(10_000 - slippage)) / 10_000n;
    }
    return {
      wallet,
      tokenIn,
      tokenOut,
      amountIn,
      quote,
      marketOut,
      minOut,
      kind: limit ? 'limit' : 'market',
      slippage,
      validFor,
    };
  }

  private short(p: Priced, has: bigint) {
    return `The wallet has only ${amount(has, p.tokenIn)} on ${p.wallet.chain.name}.`;
  }
}

const DOMAIN_TYPE = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;

/** A token by symbol or address: the wallet's known ones, its coin (to buy), or any by address. */
export async function findToken(
  wallet: DappWallet,
  wanted: string,
): Promise<Token> {
  const w = wanted.trim().toLowerCase();
  const found =
    wallet.known.find(
      (t) => t.symbol.toLowerCase() === w || t.address.toLowerCase() === w,
    ) ??
    (wallet.chain.native.toLowerCase() === w ? wallet.nativeOut : undefined);
  if (found) return found;
  if (isAddress(wanted.trim(), { strict: false }))
    return wallet.tokenInfo(getAddress(wanted.trim()));
  throw new ToolInputError(
    `"${wanted}" isn't a token known by name here. Use ${[...wallet.known.map((t) => t.symbol), ...(wallet.nativeOut ? [wallet.nativeOut.symbol] : [])].join(', ')}, or a token's contract address.`,
  );
}

/** An order as the agent reads it. */
function describe(
  o: CowOrder,
  wallet: DappWallet,
  sell: Token,
  buy: Token,
  chain: string,
) {
  const sold = BigInt(o.executedSellAmount);
  const got = BigInt(o.executedBuyAmount);
  return {
    orderId: o.uid,
    chain: wallet.chain.name,
    status: o.status,
    sell: amount(BigInt(o.sellAmount), sell),
    atLeast: amount(BigInt(o.buyAmount), buy),
    ...(sold > 0n && {
      filled: `${amount(sold, sell)} sold for ${amount(got, buy)}`,
    }),
    placed: o.creationDate,
    expires: new Date(o.validTo * 1000).toISOString(),
    link: cowOrderLink(chain, o.uid),
  };
}

/** What the network costs, in the token sold, in words (paid out of the trade). */
function networkCost(p: Priced): string | undefined {
  const fee = BigInt(p.quote.quote.feeAmount || '0');
  return fee > 0n ? `about ${amount(fee, p.tokenIn)}` : undefined;
}

/** A warning when the network's cost is a large part of the trade: it may never fill. */
function tooSmall(p: Priced): string | undefined {
  const fee = BigInt(p.quote.quote.feeAmount || '0');
  return fee * 10n > p.amountIn
    ? `The network's cost (about ${amount(fee, p.tokenIn)}) is over a tenth of the trade: it may not fill. A larger amount works better${p.wallet.chain.key === 'ethereum' ? ', or a cheaper network such as Base' : ''}.`
    : undefined;
}

function rateOf(out: bigint, p: Priced) {
  const perOne = (out * 10n ** BigInt(p.tokenIn.decimals)) / p.amountIn;
  return `1 ${p.tokenIn.symbol} ≈ ${significant(perOne, p.tokenOut.decimals)} ${p.tokenOut.symbol}`;
}

function hours(h?: number) {
  if (h === undefined) return DEFAULT_LIMIT_HOURS * 3600;
  if (!(h > 0) || h > MAX_LIMIT_HOURS)
    throw new ToolInputError(
      `expiresInHours must be above 0 and at most ${MAX_LIMIT_HOURS} (90 days).`,
    );
  return Math.round(h * 3600);
}

function slippageBps(percent?: number) {
  if (percent === undefined) return DEFAULT_SLIPPAGE_BPS;
  const bps = Math.round(percent * 100);
  if (!(bps > 0) || bps > MAX_SLIPPAGE_BPS)
    throw new ToolInputError('Slippage must be above 0% and at most 5%.');
  return bps;
}

/** "in 7 days", "in 30 minutes". */
function inWords(seconds: number) {
  const n = (v: number, unit: string) => `in ${v} ${unit}${v === 1 ? '' : 's'}`;
  if (seconds % 86_400 === 0) return n(seconds / 86_400, 'day');
  if (seconds >= 3600) return n(Math.round(seconds / 3600), 'hour');
  return n(Math.round(seconds / 60), 'minute');
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
