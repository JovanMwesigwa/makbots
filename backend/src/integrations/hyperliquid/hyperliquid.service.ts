import { Injectable, Logger } from '@nestjs/common';
import { ApiRequestError } from '@nktkas/hyperliquid';
import type { AbstractViemLocalAccount } from '@nktkas/hyperliquid/signing';
import { getAddress, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { fromUnits, toUnits } from '../amounts.js';
import {
  IntegrationApiError,
  NeedsAccessError,
  ToolInputError,
} from '../integration-tools.js';
import { WALLET_NETWORKS } from '../wallet/wallet-network.js';
import { Wallets } from '../wallet/wallet.client.js';
import { DappWallets } from '../wallets/dapp-wallets.js';
import { HyperliquidApi } from './hyperliquid.api.js';
import {
  DEFAULT_CANDLES,
  INTERVAL_MS,
  MAX_CANDLES,
  type Candle,
  type Interval,
} from './hyperliquid-candles.js';
import {
  assetIdOf,
  dexOf,
  liquidationEstimate,
  marketPrice,
  priceText,
  priceWords,
  sizeText,
  usd,
  marketMatches,
  type PerpMarket,
} from './hyperliquid-markets.js';
import {
  accountLink,
  AGENT_DAYS,
  AGENT_NAME,
  AGENT_RENEW_MS,
  HYPERLIQUID_DAPP,
  MIN_DEPOSIT_USDC,
  MIN_ORDER_USD,
  tradeLink,
} from './hyperliquid-network.js';
import {
  CCTP_DOMAINS,
  CCTP_NETWORKS,
  CircleIris,
  DEPOSIT_SIGNATURE,
  depositCalls,
  depositTime,
  feesFor,
  finalityFor,
  HYPEREVM_DOMAIN,
  isCctpNetwork,
  STANDARD_THRESHOLD,
  TOKEN_MESSENGER_V2,
  WITHDRAW_GAS_LIMIT,
  type CctpNetwork,
} from './hyperliquid-cctp.js';
import {
  checkRules,
  draftRules,
  RULE_NAMES,
  ruleProblems,
  rulesInWords,
  triggerProblems,
  type AccountNow,
  type PerpsRulesData,
} from './perps-rules.js';
import { PerpsRulesService } from './perps-rules.service.js';

export const VENUE = 'hyperliquid';

/** A position open on the account now. */
/** One of Hyperliquid's exchanges: "" (its own) or a builder-deployed one, and its name. */
export interface PerpExchange {
  dex: string;
  name: string;
}

export interface PerpPosition {
  market: string;
  isLong: boolean;
  /** In the market's units. */
  size: number;
  entryPx: number;
  markPx: number;
  valueUsd: number;
  unrealizedPnl: number;
  /** Profit or loss on the margin, as a fraction. */
  returnOnEquity: number;
  liquidationPx: number | null;
  marginUsed: number;
  leverage: number;
  marginMode: 'cross' | 'isolated';
  takeProfit?: number;
  stopLoss?: number;
  /** Funding paid (negative) or earned since it opened, in USD. */
  fundingSinceOpen: number;
}

/** An order waiting on the account (a limit order, or a take profit / stop loss). */
export interface PerpOrder {
  market: string;
  orderId: number;
  side: 'buy' | 'sell';
  /** Hyperliquid's name for it: "Limit", "Stop Market", "Take Profit Market"… */
  kind: string;
  price: number;
  size: number;
  triggerPx?: number;
  reduceOnly: boolean;
  placedAt: string;
}

/** The account: what it's worth, what's free to trade or withdraw, its positions and orders. */
/** A fill on the account, as the watcher reads it to tell how a position closed. */
export interface PerpFill {
  price: number;
  size: number;
  /** Realised P&L of the fill (0 on an opening one). */
  closedPnl: number;
  fee: number;
  orderId: number;
  /** It opened or added to the position ("Open Long"…), rather than reducing it. */
  opening: boolean;
  liquidation: boolean;
}

export interface PerpAccount {
  address: string;
  link: string;
  accountValue: number;
  withdrawable: number;
  marginUsed: number;
  positions: PerpPosition[];
  orders: PerpOrder[];
  /** Realised profit or loss since 00:00 UTC, fees included. */
  todayPnlUsd: number;
}

/** What the agent asks to open. */
export type OpenPositionInput = {
  market: string;
  side: 'long' | 'short';
  /** Its size: what it's worth in USD, or in the market's units (one of them). */
  sizeUsd?: string;
  size?: string;
  leverage: number;
  /** Market (fills now) unless a limit price is given. */
  limitPrice?: string;
  takeProfit?: string;
  stopLoss?: string;
  /** For a market order: how far past the price it may fill, in percent. */
  maxSlippagePercent?: number;
  /** Only when the user opens it in the app: an agent's rules set the margin. */
  marginMode?: 'cross' | 'isolated';
};

/** What's stored to approve an open: the ask, the size fixed in units, and the card. */
export interface OpenPositionApproval {
  order: OpenPositionInput;
  market: string;
  size: string;
  position: PositionCard;
}

/** The chat's card for a position to approve (any perps venue): chosen by `position`. */
export interface PositionCard {
  venue: string;
  venueName: string;
  market: string;
  /** The market's link on the venue. */
  link: string;
  side: 'long' | 'short';
  orderType: 'market' | 'limit';
  size: string;
  /** The unit it's counted in: "BTC", "GOLD". */
  unit: string;
  value: string;
  price: string;
  leverage: string;
  margin: string;
  marginMode: 'cross' | 'isolated';
  liquidation?: string;
  takeProfit?: string;
  stopLoss?: string;
  /** About what it makes at its take profit, and loses at its stop loss. */
  gainAtTarget?: string;
  lossAtStop?: string;
  maxSlippage?: string;
  available: string;
  account: string;
  rules: string[];
  warning?: string;
  /** What the card needs to let the user change the order before approving it. */
  ticket?: PositionTicket;
}

/** The order as numbers, and the limits it must stay within, for editing it on the card. */
export interface PositionTicket {
  /** The market's price when it was asked (mid). */
  price: number;
  szDecimals: number;
  /** The market's most leverage. */
  maxLeverage: number;
  marginMode: 'cross' | 'isolated';
  /** USDC free to trade. */
  available: number;
  minOrderUsd: number;
  maxSlippagePercent: number;
  order: {
    side: 'long' | 'short';
    sizeUsd: number;
    leverage: number;
    limitPrice?: number;
    takeProfit?: number;
    stopLoss?: number;
  };
  /** The agent's rules, as numbers (none when the user trades in the app). */
  limits?: {
    sides: 'both' | 'long' | 'short';
    maxLeverage: number;
    maxPositionUsd: number;
    /** What's already open on this market, toward maxPositionUsd. */
    heldUsd: number;
    requireStopLoss: boolean;
    maxLossPerTradeUsd?: number;
  };
}

/** What a position card is built from: the market and account, and the order in numbers. */
interface CardBase {
  market: string;
  szDecimals: number;
  marketMaxLeverage: number;
  marginMode: 'cross' | 'isolated';
  rules: string[];
  available: number;
  account: string;
  slippagePercent: number;
}
interface CardOrder {
  isLong: boolean;
  size: number;
  price: number;
  leverage: number;
  limit?: number;
  takeProfit?: number;
  stopLoss?: number;
}

/** The chat's card for a position, and its approval text: the same whether the agent asked it or the user changed it. */
export function positionCard(
  base: CardBase,
  o: CardOrder,
): { position: PositionCard; title: string; detail: string } {
  const value = o.size * o.price;
  const margin = value / o.leverage;
  const unit = base.market.replace(/^[^:]*:/, '');
  const size = sizeText(o.size, base.szDecimals);
  const sizeWords = `${size} ${unit}`;
  const side = o.isLong ? 'long' : 'short';
  const liquidation =
    base.marginMode === 'isolated'
      ? liquidationEstimate(
          o.price,
          o.isLong,
          o.leverage,
          base.marketMaxLeverage,
        )
      : undefined;
  const gain =
    o.takeProfit !== undefined
      ? Math.abs(o.takeProfit - o.price) * o.size
      : undefined;
  const loss =
    o.stopLoss !== undefined
      ? Math.abs(o.price - o.stopLoss) * o.size
      : undefined;
  const warning =
    liquidation !== undefined &&
    o.stopLoss !== undefined &&
    (o.isLong ? o.stopLoss <= liquidation : o.stopLoss >= liquidation)
      ? 'The stop loss is past the liquidation price: the position would be liquidated first.'
      : o.stopLoss === undefined
        ? 'No stop loss: the loss is limited only by the margin and liquidation.'
        : undefined;
  const position: PositionCard = {
    venue: VENUE,
    venueName: 'Hyperliquid',
    market: base.market,
    link: tradeLink(base.market),
    side,
    orderType: o.limit === undefined ? 'market' : 'limit',
    size,
    unit,
    value: usd(value),
    price: priceWords(o.price),
    leverage: `${o.leverage}x`,
    margin: usd(margin),
    marginMode: base.marginMode,
    ...(liquidation !== undefined && {
      liquidation: `about ${priceWords(liquidation)}`,
    }),
    ...(o.takeProfit !== undefined && { takeProfit: priceWords(o.takeProfit) }),
    ...(o.stopLoss !== undefined && { stopLoss: priceWords(o.stopLoss) }),
    ...(gain !== undefined && { gainAtTarget: `about +${usd(gain)}` }),
    ...(loss !== undefined && { lossAtStop: `about -${usd(loss)}` }),
    ...(o.limit === undefined && { maxSlippage: `${base.slippagePercent}%` }),
    available: usd(base.available),
    account: base.account,
    rules: base.rules,
    ...(warning && { warning }),
  };
  return {
    position,
    title: `${o.limit === undefined ? 'Open' : 'Limit order to open'} a ${o.leverage}x ${side} on ${base.market}: ${sizeWords} (${usd(value)})`,
    detail: [
      `${o.isLong ? 'Long' : 'Short'}: ${sizeWords}, worth ${usd(value)}`,
      `${o.limit === undefined ? 'At market, about' : 'At'} ${priceWords(o.price)}`,
      `Leverage: ${o.leverage}x, ${base.marginMode} margin: ${usd(margin)}`,
      ...(position.liquidation ? [`Liquidation: ${position.liquidation}`] : []),
      ...(position.takeProfit ? [`Take profit: ${position.takeProfit}`] : []),
      ...(position.stopLoss ? [`Stop loss: ${position.stopLoss}`] : []),
      `On Hyperliquid, account ${base.account}`,
    ].join('\n'),
  };
}

/** A price typed on the card: a number above 0, or nothing. */
function cardPrice(value: unknown, what: string, problems: string[]) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!(n > 0)) {
    problems.push(`${what} must be a price above 0.`);
    return undefined;
  }
  return n;
}

/**
 * The order as the user changed it on the card, before approving: checked
 * as far as can be without asking Hyperliquid (sizes, sides, the agent's
 * limits); everything is checked again, at the price then, when it opens.
 */
export function editedOpen(
  approved: OpenPositionApproval,
  edit: Record<string, unknown> | undefined,
): { input: OpenPositionApproval; detail: string } {
  const ticket = approved.position.ticket;
  const o = (edit?.order ?? undefined) as Record<string, unknown> | undefined;
  if (!ticket || !o) throw new Error('Nothing to change.');
  const problems: string[] = [];
  const side = o.side === 'long' || o.side === 'short' ? o.side : undefined;
  if (!side) problems.push('Choose long or short.');
  const isLong = side === 'long';
  const leverage = Number(o.leverage);
  if (!Number.isInteger(leverage) || leverage < 1)
    problems.push('Leverage must be a whole number, 1x or more.');
  else if (leverage > ticket.maxLeverage)
    problems.push(
      `${approved.market} allows at most ${ticket.maxLeverage}x leverage.`,
    );
  // In the market's units (what the ticket shows), or in USD.
  const units = o.size !== undefined ? Number(o.size) : undefined;
  const sizeUsd = units === undefined ? Number(o.sizeUsd) : undefined;
  if (!((units ?? sizeUsd ?? 0) > 0))
    problems.push('The size must be above 0.');
  const limit = cardPrice(o.limitPrice, 'The limit price', problems);
  const takeProfit = cardPrice(o.takeProfit, 'The take profit', problems);
  const stopLoss = cardPrice(o.stopLoss, 'The stop loss', problems);
  const price = limit ?? ticket.price;
  const size = Number(
    sizeText((units ?? (sizeUsd ?? 0) / price) || 0, ticket.szDecimals),
  );
  const value = size * price;
  if (size > 0 && value < ticket.minOrderUsd)
    problems.push(
      `That's worth ${usd(value)}: Hyperliquid takes orders worth ${usd(ticket.minOrderUsd)} or more.`,
    );
  if (side)
    problems.push(...triggerProblems(isLong, price, stopLoss, takeProfit));
  const l = ticket.limits;
  if (l && side) {
    if (l.sides !== 'both' && l.sides !== side)
      problems.push(`Your rules allow only ${l.sides} positions.`);
    if (leverage > l.maxLeverage)
      problems.push(`Your rules allow at most ${l.maxLeverage}x leverage.`);
    if (l.heldUsd + value > l.maxPositionUsd)
      problems.push(
        `Your rules allow a position worth up to ${usd(l.maxPositionUsd)}.`,
      );
    if (stopLoss === undefined && (l.requireStopLoss || l.maxLossPerTradeUsd))
      problems.push('Your rules require a stop loss.');
    if (
      stopLoss !== undefined &&
      l.maxLossPerTradeUsd !== undefined &&
      Math.abs(price - stopLoss) * size > l.maxLossPerTradeUsd
    )
      problems.push(
        `At its stop loss it would lose more than your limit of ${usd(l.maxLossPerTradeUsd)} a trade.`,
      );
  }
  if (problems.length) throw new Error(problems.join(' '));
  const order: OpenPositionInput = {
    market: approved.market,
    side: side!,
    size: sizeText(size, ticket.szDecimals),
    leverage,
    ...(limit !== undefined && { limitPrice: String(limit) }),
    ...(takeProfit !== undefined && { takeProfit: String(takeProfit) }),
    ...(stopLoss !== undefined && { stopLoss: String(stopLoss) }),
    ...(approved.order.maxSlippagePercent !== undefined && {
      maxSlippagePercent: approved.order.maxSlippagePercent,
    }),
  };
  const card = positionCard(
    {
      market: approved.market,
      szDecimals: ticket.szDecimals,
      marketMaxLeverage: ticket.maxLeverage,
      marginMode: ticket.marginMode,
      rules: approved.position.rules,
      available: ticket.available,
      account: approved.position.account,
      slippagePercent: ticket.maxSlippagePercent,
    },
    { isLong, size, price, leverage, limit, takeProfit, stopLoss },
  );
  return {
    input: {
      order,
      market: approved.market,
      size: sizeText(size, ticket.szDecimals),
      position: {
        ...card.position,
        ticket: {
          ...ticket,
          order: {
            side: side!,
            sizeUsd: Number(value.toFixed(2)),
            leverage,
            limitPrice: limit,
            takeProfit,
            stopLoss,
          },
        },
      },
    },
    detail: card.detail,
  };
}

/** What's stored to approve moving USDC in or out: the amount and the card (the bridge card). */
export interface FundsApproval {
  amount: string;
  /** The wallet's network it comes from or goes to (older approvals: Arbitrum). */
  network?: CctpNetwork;
  checkout: Record<string, unknown>;
}

/** The contracts a deposit calls: USDC's approve, then Circle's burn. */
const DEPOSIT_CONTRACTS = (usdc: Address) => [
  { to: usdc, signature: 'approve(address,uint256)' },
  { to: TOKEN_MESSENGER_V2, signature: DEPOSIT_SIGNATURE },
];

const HYPERLIQUID_NETWORK = {
  key: 'hyperliquid',
  name: 'Hyperliquid',
  family: 'hyperliquid',
  mainnet: true,
};

const MARKETS_TTL = 30_000;
const DEXES_TTL = 10 * 60_000;
const ACCOUNT_TTL = 5_000;
/** TP/SL orders fill at market: their limit price is this far past the trigger. */
const TRIGGER_SLIPPAGE = 0.1;
/** Closing at market: how far past the price it may fill. */
const CLOSE_SLIPPAGE = 0.05;
const DEFAULT_SLIPPAGE_PERCENT = 1;

/** What the agent is told while this agent has no rules: propose them on a card at once, with what the user said. */
const NO_RULES =
  "The user hasn't set this agent's trading rules on Hyperliquid yet, so it can't open positions. Don't ask for them in text: call hyperliquid_set_rules now with whatever the user has already said (e.g. the market from their ask) and leave out everything else; they get a form to fill in and approve, prefilled with it. Once approved, carry on with what they asked.";
const DAY_MS = 24 * 60 * 60_000;

/**
 * Hyperliquid perpetuals for the user's Privy wallet: markets, the
 * account, and trading through makbots' own key on it (approved by the
 * wallet the first time it's needed, and again before it expires). Opening
 * a position is checked against the user's rules for the agent and needs
 * their approval; closing, TP/SL and cancelling don't (they reduce risk).
 * Deposits go from the wallet on any of its networks Circle's CCTP reaches
 * (Base first); withdrawals go back to any of them.
 */
@Injectable()
export class Hyperliquid {
  private readonly logger = new Logger(Hyperliquid.name);
  private dexCache?: { at: number; exchanges: PerpExchange[] };
  private notesCache?: {
    at: number;
    notes: Map<string, { category?: string; keywords?: string[] }>;
  };
  private readonly marketCache = new Map<
    string,
    { at: number; markets: PerpMarket[] }
  >();
  private readonly accountCache = new Map<
    string,
    { at: number; account: PerpAccount }
  >();

  constructor(
    private readonly api: HyperliquidApi,
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    private readonly wallets: Wallets,
    private readonly dapps: DappWallets,
    private readonly rules: PerpsRulesService,
    private readonly iris: CircleIris,
  ) {}

  // ---- Markets ----

  /** The exchanges perps trade on: "" (Hyperliquid's own), then builder-deployed ones ("xyz"…). */
  async dexes(): Promise<string[]> {
    return (await this.exchanges()).map((e) => e.dex);
  }

  /** Hyperliquid's exchanges with their names: the main one (""), then the builder-deployed ones ("xyz": "XYZ"…). */
  async exchanges(): Promise<PerpExchange[]> {
    if (this.dexCache && Date.now() - this.dexCache.at < DEXES_TTL)
      return this.dexCache.exchanges;
    const found = await this.call(() => this.api.info().perpDexs());
    const exchanges = found.map((d) => ({
      dex: d?.name ?? '',
      name: d ? (d.fullName ?? d.name) : 'Hyperliquid',
    }));
    this.dexCache = { at: Date.now(), exchanges };
    return exchanges;
  }

  /**
   * Hyperliquid's own details on markets (builder exchanges'): each one's
   * category and the words it's known by ("anthropic", "claude" for
   * xyz:ANT). None if they can't be read now: markets still work.
   */
  private async notes() {
    if (this.notesCache && Date.now() - this.notesCache.at < DEXES_TTL)
      return this.notesCache.notes;
    const found = await this.api.transport
      .request<[string, { category?: string; keywords?: string[] }][]>('info', {
        type: 'perpConciseAnnotations',
      })
      .catch(() => null);
    const notes = new Map(Array.isArray(found) ? found : []);
    if (Array.isArray(found)) this.notesCache = { at: Date.now(), notes };
    return notes;
  }

  /** Every exchange's markets (one that can't be read now is left out). */
  async allMarkets(): Promise<PerpMarket[]> {
    const dexes = await this.dexes();
    const lists = await Promise.all(
      dexes.map((d) => this.markets(d).catch(() => [] as PerpMarket[])),
    );
    return lists.flat();
  }

  /** Every market on an exchange, with prices now. */
  async markets(dex = ''): Promise<PerpMarket[]> {
    const cached = this.marketCache.get(dex);
    if (cached && Date.now() - cached.at < MARKETS_TTL) return cached.markets;
    const dexes = await this.dexes();
    const index = dexes.indexOf(dex);
    if (index < 0)
      throw new ToolInputError(
        `Hyperliquid has no exchange called "${dex}". Its exchanges: ${dexes.map((d) => d || '(main)').join(', ')}.`,
      );
    const [[meta, ctxs], notes] = await Promise.all([
      this.call(() =>
        this.api.info().metaAndAssetCtxs(dex ? { dex } : undefined),
      ),
      this.notes(),
    ]);
    const markets = meta.universe.flatMap((m, i): PerpMarket[] => {
      const ctx = ctxs[i];
      if ((m as { isDelisted?: boolean }).isDelisted || !ctx) return [];
      return [
        {
          name: m.name,
          dex,
          assetId: assetIdOf(index, i),
          szDecimals: m.szDecimals,
          maxLeverage: m.maxLeverage,
          isolatedOnly: !!(
            (m as { onlyIsolated?: boolean }).onlyIsolated ||
            (m as { marginMode?: string }).marginMode
          ),
          markPx: Number(ctx.markPx),
          ...(ctx.midPx && { midPx: Number(ctx.midPx) }),
          prevDayPx: Number(ctx.prevDayPx),
          funding: Number(ctx.funding),
          openInterest: Number(ctx.openInterest),
          dayVolumeUsd: Number(ctx.dayNtlVlm),
          ...(notes.get(m.name)?.category && {
            category: notes.get(m.name)!.category,
          }),
          ...(notes.get(m.name)?.keywords?.length && {
            keywords: notes.get(m.name)!.keywords,
          }),
        },
      ];
    });
    this.marketCache.set(dex, { at: Date.now(), markets });
    return markets;
  }

  /** Drops an exchange's cached markets, so the next read has prices now (a strategy firing). */
  forgetMarkets(dex = '') {
    this.marketCache.delete(dex);
  }

  /** One market by name ("BTC", "xyz:GOLD"; case aside), or a refusal saying what's close. */
  async market(name: string): Promise<PerpMarket> {
    const wanted = name.trim();
    const markets = await this.markets(dexOf(wanted));
    const found = markets.find(
      (m) => m.name.toLowerCase() === wanted.toLowerCase(),
    );
    if (found) return found;
    const bare = wanted.replace(/^[^:]*:/, '').toUpperCase();
    const all = await this.allMarkets();
    const symbol = (m: PerpMarket) =>
      m.name.replace(/^[^:]*:/, '').toUpperCase();
    // Named without its exchange: the one builder exchange that has it.
    if (!dexOf(wanted)) {
      // Its ticker on a builder exchange, else a word it's known by ("anthropic").
      const bySymbol = all.filter((m) => m.dex && symbol(m) === bare);
      const elsewhere = bySymbol.length
        ? bySymbol
        : all.filter((m) => m.keywords?.some((k) => k.toUpperCase() === bare));
      if (elsewhere.length === 1) return elsewhere[0];
      if (elsewhere.length > 1)
        throw new ToolInputError(
          `"${wanted}" is on several of Hyperliquid's exchanges, each its own market with its own price: ${await this.listed(elsewhere)}. Ask the user which, or take the busiest.`,
        );
    }
    // Close names on any exchange: "ANTHROPIC" finds ANT and ANTH.
    const like = all
      .filter((m) => {
        const s = symbol(m);
        return (
          s.includes(bare) ||
          (s.length >= 3 && bare.startsWith(s)) ||
          marketMatches(m, bare)
        );
      })
      .sort((a, b) => (b.dayVolumeUsd ?? 0) - (a.dayVolumeUsd ?? 0))
      .slice(0, 6);
    throw new ToolInputError(
      `Hyperliquid has no market "${wanted}".${like.length ? ` Close ones: ${await this.listed(like)}.` : ''} Markets on builder exchanges are named with the exchange, e.g. "xyz:GOLD": search them all with hyperliquid_markets.`,
    );
  }

  /** Markets in words, with their exchange's name, price and volume. */
  private async listed(markets: PerpMarket[]): Promise<string> {
    const names = new Map((await this.exchanges()).map((e) => [e.dex, e.name]));
    return markets
      .map(
        (m) =>
          `${m.name} (${m.dex ? names.get(m.dex) : 'main exchange'}, ${priceWords(m.midPx ?? m.markPx)}, ${usd(m.dayVolumeUsd ?? 0)} traded in 24h)`,
      )
      .join('; ');
  }

  /** A market's last `count` candles of an interval, oldest first, with what they say (summarize). */
  async candles(name: string, interval: Interval, count = DEFAULT_CANDLES) {
    const market = await this.market(name);
    const n = Math.min(Math.max(Math.floor(count), 20), MAX_CANDLES);
    const endTime = Date.now();
    const raw = await this.call(() =>
      this.api.info().candleSnapshot({
        coin: market.name,
        interval,
        // One more than asked: the current candle is still forming.
        startTime: endTime - (n + 1) * INTERVAL_MS[interval],
        endTime,
      }),
    );
    const candles: Candle[] = raw.slice(-n).map((k) => ({
      t: k.t,
      o: Number(k.o),
      h: Number(k.h),
      l: Number(k.l),
      c: Number(k.c),
      v: Number(k.v),
    }));
    return { market: market.name, interval, candles };
  }

  /** The order book's best levels on a market. */
  async book(name: string, depth = 10) {
    const market = await this.market(name);
    const book = await this.call(() =>
      this.api.info().l2Book({ coin: market.name }),
    );
    const level = (l: { px: string; sz: string; n: number }) => ({
      price: Number(l.px),
      size: Number(l.sz),
      orders: l.n,
    });
    const [bids = [], asks = []] = book?.levels ?? [];
    return {
      market: market.name,
      bids: bids.slice(0, depth).map(level),
      asks: asks.slice(0, depth).map(level),
    };
  }

  // ---- The account ----

  /** The user's Hyperliquid account: their Privy wallet's address (lowercase). */
  async address(userId: string): Promise<string> {
    const addresses = await this.wallets.addresses(userId);
    if (!addresses)
      throw new NeedsAccessError(
        'wallet',
        "Your Hyperliquid account is your Privy wallet's: connect the wallet to use it.",
      );
    return addresses.evm.toLowerCase();
  }

  /**
   * The account now: on Hyperliquid's own exchange and on the builder
   * exchanges the user's rules or positions involve. Kept a few seconds.
   */
  async account(userId: string, fresh = false): Promise<PerpAccount> {
    const cached = this.accountCache.get(userId);
    if (!fresh && cached && Date.now() - cached.at < ACCOUNT_TTL)
      return cached.account;
    const user = await this.address(userId);
    const dexes = await this.dexesFor(userId);
    const info = this.api.info();
    const [states, orderLists, fills] = await Promise.all([
      this.call(() =>
        Promise.all(
          dexes.map((dex) =>
            info.clearinghouseState({ user, ...(dex && { dex }) }),
          ),
        ),
      ),
      this.call(() =>
        Promise.all(
          dexes.map((dex) =>
            info.frontendOpenOrders({ user, ...(dex && { dex }) }),
          ),
        ),
      ),
      this.call(() =>
        info.userFillsByTime({ user, startTime: startOfDayUtc() }),
      ),
    ]);
    const orders: PerpOrder[] = orderLists.flat().map((o) => ({
      market: o.coin,
      orderId: o.oid,
      side: o.side === 'B' ? 'buy' : 'sell',
      kind: o.orderType,
      price: Number(o.limitPx),
      size: Number(o.sz),
      ...(o.isTrigger && { triggerPx: Number(o.triggerPx) }),
      reduceOnly: o.reduceOnly,
      placedAt: new Date(o.timestamp).toISOString(),
    }));
    const positions = states.flatMap((s) =>
      s.assetPositions.map(({ position: p }): PerpPosition => {
        const szi = Number(p.szi);
        const isLong = szi > 0;
        const size = Math.abs(szi);
        const valueUsd = Number(p.positionValue);
        const triggers = orders.filter(
          (o) => o.market === p.coin && o.triggerPx !== undefined,
        );
        const tp = triggers.find((o) => /take profit/i.test(o.kind));
        const sl = triggers.find((o) => /stop/i.test(o.kind));
        return {
          market: p.coin,
          isLong,
          size,
          entryPx: Number(p.entryPx),
          markPx: size ? valueUsd / size : 0,
          valueUsd,
          unrealizedPnl: Number(p.unrealizedPnl),
          returnOnEquity: Number(p.returnOnEquity),
          liquidationPx: p.liquidationPx ? Number(p.liquidationPx) : null,
          marginUsed: Number(p.marginUsed),
          leverage: p.leverage.value,
          marginMode: p.leverage.type,
          ...(tp?.triggerPx && { takeProfit: tp.triggerPx }),
          ...(sl?.triggerPx && { stopLoss: sl.triggerPx }),
          fundingSinceOpen: -Number(p.cumFunding.sinceOpen),
        };
      }),
    );
    const sum = (f: (s: (typeof states)[number]) => string) =>
      states.reduce((total, s) => total + Number(f(s)), 0);
    const account: PerpAccount = {
      address: user,
      link: accountLink(user),
      accountValue: sum((s) => s.marginSummary.accountValue),
      withdrawable: Number(states[0]?.withdrawable ?? 0),
      marginUsed: sum((s) => s.marginSummary.totalMarginUsed),
      positions,
      orders,
      todayPnlUsd: fills.reduce(
        (total, f) => total + Number(f.closedPnl) - Number(f.fee),
        0,
      ),
    };
    this.accountCache.set(userId, { at: Date.now(), account });
    return account;
  }

  /** The account's fills on a market since a time, oldest first: price, size, realised result, fee, the order it was, and whether it opened or was a liquidation. */
  async fillsSince(userId: string, market: string, since: Date) {
    const user = await this.address(userId);
    const fills = await this.call(() =>
      this.api
        .info()
        .userFillsByTime({ user, startTime: since.getTime() - 60_000 }),
    );
    return fills
      .filter((f) => f.coin === market)
      .sort((a, b) => a.time - b.time)
      .map((f): PerpFill => ({
        price: Number(f.px),
        size: Number(f.sz),
        closedPnl: Number(f.closedPnl),
        fee: Number(f.fee),
        orderId: f.oid,
        opening: /^open/i.test(f.dir),
        liquidation:
          !!(f as { liquidation?: unknown }).liquidation ||
          /liquidat/i.test(f.dir),
      }));
  }

  /** Funding on a market since a time, in USD: positive received, negative paid. */
  async fundingSince(userId: string, market: string, since: Date) {
    const user = await this.address(userId);
    const rows = await this.call(() =>
      this.api.info().userFunding({ user, startTime: since.getTime() }),
    );
    return rows
      .filter((r) => r.delta.coin === market)
      .reduce((total, r) => total + Number(r.delta.usdc), 0);
  }

  /** An order's kind, as Hyperliquid names it ("Take Profit Market", "Stop Market", "Market"…); null if unknown. */
  async orderKind(userId: string, orderId: number): Promise<string | null> {
    const user = await this.address(userId);
    const res = await this.call(() =>
      this.api.info().orderStatus({ user, oid: orderId }),
    );
    return res.status === 'order' ? res.order.order.orderType : null;
  }

  /** The account and the agent's rules, for the agent. */
  async overview(userId: string, agentId: string) {
    const [account, rules] = await Promise.all([
      this.account(userId),
      agentId ? this.rules.get(userId, agentId, VENUE) : null,
    ]);
    return {
      shown:
        "The user sees the account as a card in the chat (value, free to trade, P&L, each position and order). Don't repeat the figures: say what matters.",
      venue: VENUE,
      venueName: 'Hyperliquid',
      account: accountFigures(account),
      withdrawableMeans: 'USDC free to trade or withdraw',
      rules: rules ? rulesInWords(rules) : NO_RULES,
      rulesSet: !!rules,
    };
  }

  // ---- The agent's rules ----

  /** Rules as given, checked, with each market as Hyperliquid names it: refused in words if anything's missing or unknown. */
  async checkedRules(input: Parameters<typeof checkRules>[0]) {
    const { rules, problems } = checkRules(input);
    if (!rules) throw new ToolInputError(problems.join(' '));
    const markets = await Promise.all(
      rules.markets.map((m) => this.market(m).then((found) => found.name)),
    );
    return { ...rules, markets: [...new Set(markets)] };
  }

  /** Rules the agent proposes, to approve: what they'd be, and what they replace. */
  async reviewRules(
    userId: string,
    agentId: string,
    input: Parameters<typeof checkRules>[0],
  ) {
    const previous = agentId
      ? await this.rules.get(userId, agentId, VENUE)
      : null;
    const title = previous
      ? 'Change my Hyperliquid trading rules'
      : 'Set my Hyperliquid trading rules';
    const replacing = previous
      ? ['', 'Replacing:', ...rulesInWords(previous)]
      : [];
    const { rules } = checkRules({ ...input, paused: false });
    if (rules) {
      const checked = await this.checkedRules({ ...rules, paused: false });
      return {
        input: { venue: VENUE, venueName: 'Hyperliquid', rules: checked },
        title,
        detail: [...rulesInWords(checked), ...replacing].join('\n'),
      };
    }
    // Not all there: the card is a form with what the user said so far, to complete.
    const { draft, missing } = draftRules(input);
    if (draft.markets)
      draft.markets = [
        ...new Set(
          await Promise.all(
            draft.markets.map((m) => this.market(m).then((f) => f.name)),
          ),
        ),
      ];
    return {
      input: {
        venue: VENUE,
        venueName: 'Hyperliquid',
        rules: draft,
        missing,
      },
      title,
      detail: [
        ...Object.entries(draft).map(
          ([k, v]) =>
            `${RULE_NAMES[k as keyof typeof RULE_NAMES]}: ${Array.isArray(v) ? v.join(', ') : String(v)}`,
        ),
        `To fill in on the card: ${missing.map((k) => RULE_NAMES[k]).join(', ')}`,
        ...replacing,
      ].join('\n'),
    };
  }

  // ---- Opening a position (approved by the user) ----

  /** A position to approve: priced, checked against the rules and the account, and its card (editable before approving). */
  async reviewOpen(
    userId: string,
    /** The agent asking (its rules hold), or null: the user, in the app. */
    agentId: string | null,
    input: OpenPositionInput,
  ) {
    const p = await this.prepareOpen(userId, agentId, input);
    const { market, rules, account, isLong, size, price, leverage } = p;
    const card = positionCard(
      {
        market: market.name,
        szDecimals: market.szDecimals,
        marketMaxLeverage: market.maxLeverage,
        marginMode: p.marginMode,
        rules: rules ? rulesInWords(rules) : [],
        available: account.withdrawable,
        account: account.address,
        slippagePercent: p.slippagePercent,
      },
      {
        isLong,
        size,
        price,
        leverage,
        limit: p.limit,
        takeProfit: p.takeProfit,
        stopLoss: p.stopLoss,
      },
    );
    const held = account.positions.find((x) => x.market === market.name);
    const ticket: PositionTicket = {
      price: market.midPx ?? market.markPx,
      szDecimals: market.szDecimals,
      maxLeverage: market.maxLeverage,
      marginMode: p.marginMode,
      available: account.withdrawable,
      minOrderUsd: MIN_ORDER_USD,
      maxSlippagePercent: p.slippagePercent,
      order: {
        side: isLong ? 'long' : 'short',
        sizeUsd: Number((size * price).toFixed(2)),
        leverage,
        limitPrice: p.limit,
        takeProfit: p.takeProfit,
        stopLoss: p.stopLoss,
      },
      ...(rules && {
        limits: {
          sides: rules.sides,
          maxLeverage: rules.maxLeverage,
          maxPositionUsd: Number(rules.maxPositionUsd),
          heldUsd: held && held.isLong === isLong ? held.valueUsd : 0,
          requireStopLoss: rules.requireStopLoss,
          ...(rules.maxLossPerTradeUsd && {
            maxLossPerTradeUsd: Number(rules.maxLossPerTradeUsd),
          }),
        },
      }),
    };
    const approval: OpenPositionApproval = {
      order: input,
      market: market.name,
      size: sizeText(size, market.szDecimals),
      position: { ...card.position, ticket },
    };
    return { input: approval, title: card.title, detail: card.detail };
  }

  /** Whether a position could open now (the rules, the market, the account), without opening it: refused in words if not. */
  async checkOpen(
    userId: string,
    agentId: string | null,
    input: OpenPositionInput,
    /** Read the account now, not from the cache (a deposit may just have landed). */
    fresh = false,
  ): Promise<void> {
    await this.prepareOpen(userId, agentId, input, fresh);
  }

  /** Each market's mid price now on an exchange ("" the main one), fresh (not cached): for strategies' triggers. */
  async mids(dex = ''): Promise<Map<string, number>> {
    const found = await this.call(() =>
      this.api.info().allMids(dex ? { dex } : undefined),
    );
    const mids = new Map<string, number>();
    for (const [coin, px] of Object.entries(found)) {
      const name = dex && !coin.includes(':') ? `${dex}:${coin}` : coin;
      const n = Number(px);
      if (n > 0) mids.set(name, n);
    }
    return mids;
  }

  /** Opens a position the user asked for in the app (they are the approver): checked, then opened. */
  async openByUser(userId: string, input: OpenPositionInput) {
    const review = await this.reviewOpen(userId, null, input);
    return this.open(userId, null, review.input);
  }

  /**
   * Opens an approved position: checked against the rules and the account
   * again (prices move), leverage set, then the order with its TP/SL. The
   * size is exactly the one approved.
   */
  async open(
    userId: string,
    agentId: string | null,
    approved: OpenPositionApproval,
  ) {
    const p = await this.prepareOpen(
      userId,
      agentId,
      { ...approved.order, size: approved.size, sizeUsd: undefined },
      true,
    );
    const { market, isLong, size, leverage, marginMode } = p;
    const exchange = await this.trader(userId);
    await this.call(() =>
      exchange.updateLeverage({
        asset: market.assetId,
        isCross: marginMode === 'cross',
        leverage,
      }),
    );
    const sz = sizeText(size, market.szDecimals);
    const entry = {
      a: market.assetId,
      b: isLong,
      p:
        p.limit === undefined
          ? marketPrice(
              p.price,
              isLong,
              p.slippagePercent / 100,
              market.szDecimals,
            )
          : priceText(p.limit, market.szDecimals),
      s: sz,
      r: false,
      t: {
        limit: {
          tif: p.limit === undefined ? ('Ioc' as const) : ('Gtc' as const),
        },
      },
    };
    const triggers = [
      ...(p.takeProfit !== undefined
        ? [triggerOrder(market, !isLong, sz, p.takeProfit, 'tp')]
        : []),
      ...(p.stopLoss !== undefined
        ? [triggerOrder(market, !isLong, sz, p.stopLoss, 'sl')]
        : []),
    ];
    const result = await this.call(() =>
      exchange.order({
        orders: [entry, ...triggers],
        grouping: triggers.length ? 'normalTpsl' : 'na',
      }),
    );
    this.accountCache.delete(userId);
    const [first] = result.response.data.statuses;
    const side = isLong ? 'long' : 'short';
    if (first && typeof first === 'object' && 'filled' in first) {
      const filled = first.filled;
      return {
        status: 'opened',
        position: `${side} ${filled.totalSz} ${market.name}`,
        filledSize: Number(filled.totalSz),
        filledPrice: Number(filled.avgPx),
        averagePrice: priceWords(Number(filled.avgPx)),
        leverage: `${leverage}x ${marginMode}`,
        ...(p.takeProfit !== undefined && {
          takeProfit: priceWords(p.takeProfit),
        }),
        ...(p.stopLoss !== undefined && { stopLoss: priceWords(p.stopLoss) }),
        link: tradeLink(market.name),
      };
    }
    if (first && typeof first === 'object' && 'resting' in first)
      return {
        status: 'waiting',
        note: `The limit order to open a ${side} rests on the book at ${priceWords(p.limit!)} until it fills or is cancelled.`,
        orderId: first.resting.oid,
        link: tradeLink(market.name),
      };
    throw new ToolInputError(
      `Hyperliquid didn't open it: ${JSON.stringify(first)}. Nothing was opened.`,
    );
  }

  /** The open asked for, priced and checked: refused in words if it breaks a rule or can't be done. */
  private async prepareOpen(
    userId: string,
    /** The agent asking (its rules hold), or null: the user, in the app. */
    agentId: string | null,
    input: OpenPositionInput,
    fresh = false,
  ) {
    const rules = agentId ? await this.rules.get(userId, agentId, VENUE) : null;
    if (agentId && !rules)
      throw new ToolInputError(`${NO_RULES} Nothing was opened.`);
    const marginMode = rules?.marginMode ?? input.marginMode;
    if (marginMode !== 'cross' && marginMode !== 'isolated')
      throw new ToolInputError('Choose cross or isolated margin.');
    const market = await this.market(input.market);
    const account = await this.account(userId, fresh);
    const isLong = input.side === 'long';
    const leverage = Math.floor(input.leverage);
    const limit = optionalNumber(input.limitPrice, 'The limit price');
    const takeProfit = optionalNumber(input.takeProfit, 'The take profit');
    const stopLoss = optionalNumber(input.stopLoss, 'The stop loss');
    const mid = market.midPx ?? market.markPx;
    const price = limit ?? mid;
    const slippagePercent =
      input.maxSlippagePercent ?? DEFAULT_SLIPPAGE_PERCENT;
    const problems: string[] = [];
    if (!(leverage >= 1)) problems.push('Leverage must be at least 1x.');
    if (leverage > market.maxLeverage)
      problems.push(
        `${market.name} allows at most ${market.maxLeverage}x leverage.`,
      );
    if (market.isolatedOnly && marginMode === 'cross')
      problems.push(
        rules
          ? `${market.name} takes isolated margin only, and the user's rules say cross.`
          : `${market.name} takes isolated margin only.`,
      );
    if (slippagePercent <= 0 || slippagePercent > 5)
      problems.push('Slippage must be above 0% and at most 5%.');
    if (!!input.size === !!input.sizeUsd)
      problems.push(
        'Give its size one way: sizeUsd (what it is worth in USD) or size (in the market’s units).',
      );
    const size = input.size
      ? Number(input.size)
      : Number(input.sizeUsd) / price;
    if (!(size > 0)) problems.push('The size must be above zero.');
    const rounded = Number(sizeText(size, market.szDecimals));
    const value = rounded * price;
    if (rounded > 0 && value < MIN_ORDER_USD)
      problems.push(
        `That's worth ${usd(value)}: Hyperliquid takes orders worth ${usd(MIN_ORDER_USD)} or more.`,
      );
    if (limit !== undefined && (isLong ? limit > mid * 1.5 : limit < mid * 0.5))
      problems.push(
        `A limit at ${priceWords(limit)} is far past the price (${priceWords(mid)}): it would fill at once. For now, leave limitPrice out.`,
      );
    problems.push(...triggerProblems(isLong, price, stopLoss, takeProfit));
    const margin = value / Math.max(leverage, 1);
    if (margin > account.withdrawable)
      problems.push(
        `It needs about ${usd(margin)} of margin, and the account has ${usd(account.withdrawable)} free. Deposit USDC first (hyperliquid_deposit), or make it smaller.`,
      );
    if (rules)
      problems.push(
        ...ruleProblems(
          rules,
          {
            market: market.name,
            isLong,
            size: rounded,
            entryPx: price,
            leverage,
            marginMode,
            stopLoss,
            takeProfit,
          },
          accountNow(account),
        ),
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was opened.`);
    return {
      market,
      rules,
      marginMode,
      account,
      isLong,
      size: rounded,
      price,
      leverage,
      limit,
      takeProfit,
      stopLoss,
      slippagePercent,
    };
  }

  // ---- Reducing risk (no approval) ----

  /**
   * Sets or replaces a position's take profit and stop loss ("none"
   * removes one). The rules still hold: a required stop loss can't be
   * removed, or moved past the user's most to lose a trade.
   */
  async setTpsl(
    userId: string,
    /** The agent asking (its rules hold), or null: the user, in the app. */
    agentId: string | null,
    input: { market: string; takeProfit?: string; stopLoss?: string },
  ) {
    if (input.takeProfit === undefined && input.stopLoss === undefined)
      throw new ToolInputError('Give a takeProfit, a stopLoss, or both.');
    const [market, account, rules] = await Promise.all([
      this.market(input.market),
      this.account(userId, true),
      agentId ? this.rules.get(userId, agentId, VENUE) : null,
    ]);
    const position = this.positionOn(account, market.name);
    const remove = (v?: string) => v?.trim().toLowerCase() === 'none';
    const tp = remove(input.takeProfit)
      ? undefined
      : optionalNumber(input.takeProfit, 'The take profit');
    const sl = remove(input.stopLoss)
      ? undefined
      : optionalNumber(input.stopLoss, 'The stop loss');
    const problems = triggerProblems(position.isLong, position.markPx, sl, tp);
    if (remove(input.stopLoss) && rules?.requireStopLoss)
      problems.push("The user requires a stop loss: it can't be removed.");
    if (sl !== undefined && rules?.maxLossPerTradeUsd) {
      const loss = Math.abs(position.entryPx - sl) * position.size;
      if (loss > Number(rules.maxLossPerTradeUsd))
        problems.push(
          `At that stop the position would lose about ${usd(loss)}, over the user's limit of $${rules.maxLossPerTradeUsd} a trade.`,
        );
    }
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was changed.`);

    const exchange = await this.trader(userId);
    const replaced = account.orders.filter(
      (o) =>
        o.market === market.name &&
        o.triggerPx !== undefined &&
        ((input.takeProfit !== undefined && /take profit/i.test(o.kind)) ||
          (input.stopLoss !== undefined && /stop/i.test(o.kind))),
    );
    if (replaced.length)
      await this.call(() =>
        exchange.cancel({
          cancels: replaced.map((o) => ({ a: market.assetId, o: o.orderId })),
        }),
      );
    const sz = sizeText(position.size, market.szDecimals);
    const triggers = [
      ...(tp !== undefined
        ? [triggerOrder(market, !position.isLong, sz, tp, 'tp')]
        : []),
      ...(sl !== undefined
        ? [triggerOrder(market, !position.isLong, sz, sl, 'sl')]
        : []),
    ];
    if (triggers.length)
      await this.call(() =>
        exchange.order({ orders: triggers, grouping: 'positionTpsl' }),
      );
    this.accountCache.delete(userId);
    return {
      market: market.name,
      takeProfit:
        tp !== undefined
          ? priceWords(tp)
          : remove(input.takeProfit)
            ? 'removed'
            : position.takeProfit
              ? priceWords(position.takeProfit)
              : 'none',
      stopLoss:
        sl !== undefined
          ? priceWords(sl)
          : remove(input.stopLoss)
            ? 'removed'
            : position.stopLoss
              ? priceWords(position.stopLoss)
              : 'none',
    };
  }

  /** Closes a position at market, all of it or a percentage; its TP/SL go with it when it's all. */
  async close(userId: string, input: { market: string; percent?: number }) {
    const percent = input.percent ?? 100;
    if (!(percent > 0 && percent <= 100))
      throw new ToolInputError(
        'The percentage to close must be from 1 to 100.',
      );
    const [market, account] = await Promise.all([
      this.market(input.market),
      this.account(userId, true),
    ]);
    const position = this.positionOn(account, market.name);
    const exchange = await this.trader(userId);
    const size =
      percent === 100
        ? sizeText(position.size, market.szDecimals)
        : sizeText((position.size * percent) / 100, market.szDecimals);
    if (!(Number(size) > 0))
      throw new ToolInputError('That closes less than the smallest size.');
    const price = market.midPx ?? market.markPx;
    const result = await this.call(() =>
      exchange.order({
        orders: [
          {
            a: market.assetId,
            b: !position.isLong,
            p: marketPrice(
              price,
              !position.isLong,
              CLOSE_SLIPPAGE,
              market.szDecimals,
            ),
            s: size,
            r: true,
            t: { limit: { tif: 'Ioc' } },
          },
        ],
        grouping: 'na',
      }),
    );
    if (percent === 100) {
      const leftovers = account.orders.filter(
        (o) => o.market === market.name && o.reduceOnly,
      );
      if (leftovers.length)
        await exchange
          .cancel({
            cancels: leftovers.map((o) => ({
              a: market.assetId,
              o: o.orderId,
            })),
          })
          .catch((error: unknown) =>
            this.logger.warn(`TP/SL left after closing: ${String(error)}`),
          );
    }
    this.accountCache.delete(userId);
    const [first] = result.response.data.statuses;
    const filled =
      first && typeof first === 'object' && 'filled' in first
        ? first.filled
        : undefined;
    if (!filled)
      throw new ToolInputError(
        `Hyperliquid didn't close it: ${JSON.stringify(first)}.`,
      );
    const pnl =
      (Number(filled.avgPx) - position.entryPx) *
      Number(filled.totalSz) *
      (position.isLong ? 1 : -1);
    return {
      closed: `${filled.totalSz} of the ${position.isLong ? 'long' : 'short'} on ${market.name}${percent === 100 ? ' (all of it)' : ''}`,
      averagePrice: priceWords(Number(filled.avgPx)),
      result: `about ${pnl >= 0 ? '+' : ''}${usd(pnl)} before fees`,
    };
  }

  /** Closes every position at market. */
  async closeAll(userId: string) {
    const account = await this.account(userId, true);
    if (!account.positions.length)
      return { closed: [], note: 'No open positions.' };
    const results = [];
    for (const position of account.positions)
      results.push(
        await this.close(userId, { market: position.market }).then(
          (closed) => ({ market: position.market, ...closed }),
          (error: unknown) => ({
            market: position.market,
            error: error instanceof Error ? error.message : String(error),
          }),
        ),
      );
    return { closed: results };
  }

  /** Cancels a waiting order. A required stop loss stays. */
  async cancel(
    userId: string,
    agentId: string | null,
    input: { market: string; orderId: number },
  ) {
    const [market, account, rules] = await Promise.all([
      this.market(input.market),
      this.account(userId, true),
      agentId ? this.rules.get(userId, agentId, VENUE) : null,
    ]);
    const order = account.orders.find(
      (o) => o.orderId === input.orderId && o.market === market.name,
    );
    if (!order)
      throw new ToolInputError(
        `There's no open order ${input.orderId} on ${market.name}.`,
      );
    const hasPosition = account.positions.some((p) => p.market === market.name);
    if (
      rules?.requireStopLoss &&
      hasPosition &&
      order.triggerPx !== undefined &&
      /stop/i.test(order.kind)
    )
      throw new ToolInputError(
        "That's the position's stop loss, and the user requires one: move it with hyperliquid_set_tpsl instead, or close the position.",
      );
    const exchange = await this.trader(userId);
    await this.call(() =>
      exchange.cancel({ cancels: [{ a: market.assetId, o: order.orderId }] }),
    );
    this.accountCache.delete(userId);
    return {
      cancelled: `${order.kind} order ${order.orderId} on ${market.name}`,
    };
  }

  // ---- Moving USDC in and out (approved by the user) ----

  /**
   * A deposit to approve: USDC from the Privy wallet on any of its CCTP
   * networks (Base unless another is named, or Base doesn't hold enough),
   * straight to the same address's Hyperliquid account.
   */
  async reviewDeposit(
    userId: string,
    agentId: string,
    amount: string,
    from?: string,
  ) {
    const p = await this.prepareDeposit(userId, agentId, amount, from);
    if (p.problems.length)
      throw new ToolInputError(`${p.problems.join(' ')} Nothing was sent.`);
    const { wallet, token, units, fees, network } = p;
    const [fee, limit] = await Promise.all([
      wallet.networkFee(200_000n),
      wallet.limit(agentId),
    ]);
    const words = `${fromUnits(units, token.decimals)} USDC`;
    const arrives = fromUnits(units - fees.expected, token.decimals);
    const approval: FundsApproval = {
      amount: fromUnits(units, token.decimals),
      network,
      checkout: {
        app: 'hyperliquid',
        walletApp: wallet.walletApp,
        from: networkOf(wallet.chain),
        to: HYPERLIQUID_NETWORK,
        wallet: wallet.address,
        recipient: wallet.address,
        send: { symbol: 'USDC', amount: fromUnits(units, token.decimals) },
        receive: { symbol: 'USDC', amount: arrives },
        arrives: depositTime(network),
        route: `Through Circle's CCTP, credited to the same address's Hyperliquid account to trade perps. ${fromUnits(p.has - units, token.decimals)} USDC stays in the wallet on ${wallet.chain.name}.`,
        fees: [
          `Circle about ${fromUnits(fees.expected, token.decimals)} USDC (at most ${fromUnits(fees.maxFee, token.decimals)})`,
          fee && `network fee ${fee}`,
        ]
          .filter(Boolean)
          .join(' · '),
        ...(limit && { spendingLimit: limit }),
      },
    };
    return {
      input: approval,
      title: `Deposit ${words} to Hyperliquid from ${wallet.chain.name}`,
      detail: [
        `Send: ${words} from the Privy wallet on ${wallet.chain.name}`,
        `To: ${wallet.address}'s Hyperliquid account through Circle's CCTP, about ${arrives} USDC ${depositTime(network)}`,
      ].join('\n'),
    };
  }

  async deposit(userId: string, agentId: string, approved: FundsApproval) {
    const p = await this.prepareDeposit(
      userId,
      agentId,
      approved.amount,
      approved.network ?? 'arbitrum',
    );
    if (p.problems.length)
      throw new ToolInputError(`${p.problems.join(' ')} Nothing was sent.`);
    const { wallet, token, units, fees, network } = p;
    const words = fromUnits(units, token.decimals);
    const [approve, burn] = depositCalls({
      usdc: token.address as Address,
      units,
      maxFee: fees.maxFee,
      network,
      recipient: wallet.address,
    });
    const result = await wallet.send(
      agentId,
      [
        { ...approve, step: `letting Circle move ${words} USDC` },
        { ...burn, step: `depositing ${words} USDC to Hyperliquid` },
      ],
      DEPOSIT_CONTRACTS(token.address as Address),
    );
    this.accountCache.delete(userId);
    const link = result.hash
      ? `${wallet.chain.explorer}/tx/${result.hash}`
      : undefined;
    const when = depositTime(network);
    // `bridged`: the chat's bridge card shows it as its receipt.
    return {
      deposited: `${words} USDC from ${wallet.chain.name}`,
      arrives: `on Hyperliquid ${when}`,
      ...(link && { link }),
      ...(result.pending && { note: 'Sent, still being confirmed.' }),
      bridged: {
        ...(link && { link }),
        note: result.pending
          ? `Sent, still being confirmed: it reaches Hyperliquid shortly after.`
          : `Reaches your Hyperliquid account ${when}`,
      },
    };
  }

  private async prepareDeposit(
    userId: string,
    agentId: string,
    amount: string,
    from?: string,
  ) {
    const problems: string[] = [];
    let units = 0n;
    try {
      units = toUnits(amount, 6);
    } catch {
      problems.push('The amount must be a plain number, e.g. "25".');
    }
    if (from && !isCctpNetwork(from))
      throw new ToolInputError(
        `Deposits to Hyperliquid go from ${CCTP_NETWORKS.join(', ')}, not "${from}".`,
      );
    const network =
      (from as CctpNetwork | undefined) ?? (await this.richest(userId, units));
    const wallet = await this.dapps.pick(
      userId,
      network,
      HYPERLIQUID_DAPP,
      'privy',
    );
    const token = wallet.known.find((t) => t.symbol === 'USDC');
    if (!token)
      throw new ToolInputError(
        `The wallet can't hold USDC on ${wallet.chain.name}.`,
      );
    const has = await wallet.balance(token);
    const fees = feesFor(
      await this.iris.fees(CCTP_DOMAINS[network], HYPEREVM_DOMAIN, true),
      units,
      finalityFor(network),
    );
    if (units > 0n && units < toUnits(String(MIN_DEPOSIT_USDC), 6))
      problems.push(`Deposit at least ${MIN_DEPOSIT_USDC} USDC.`);
    else if (units > 0n && units <= fees.maxFee)
      problems.push(
        `Circle's fees (up to ${fromUnits(fees.maxFee, 6)} USDC) would take it all: deposit more.`,
      );
    if (units > 0n && has < units)
      problems.push(
        `The wallet has ${fromUnits(has, token.decimals)} USDC on ${wallet.chain.name}${from ? '' : ', and no network holds enough'}.`,
      );
    if (units > 0n) {
      const ready = await wallet.ready(agentId, {
        spends: { token, units },
        tokens: [token],
        contracts: DEPOSIT_CONTRACTS(token.address as Address),
      });
      problems.push(...ready.problems);
    }
    return { wallet, token, units, has, fees, network, problems };
  }

  /** The Privy wallet's address and its USDC on a network (what a deposit can send from there). */
  async walletUsdc(userId: string, network: CctpNetwork = 'base') {
    const wallet = await this.dapps.pick(
      userId,
      network,
      HYPERLIQUID_DAPP,
      'privy',
    );
    const token = wallet.known.find((t) => t.symbol === 'USDC');
    const units = token ? await wallet.balance(token) : 0n;
    return {
      address: wallet.address,
      network: wallet.chain.name,
      usdc: Number(fromUnits(units, token?.decimals ?? 6)),
    };
  }

  /** The network to deposit from: Base if it holds enough, else the first that does, else Base. */
  private async richest(userId: string, units: bigint): Promise<CctpNetwork> {
    for (const network of CCTP_NETWORKS) {
      const wallet = await this.dapps
        .pick(userId, network, HYPERLIQUID_DAPP, 'privy')
        .catch(() => undefined);
      const token = wallet?.known.find((t) => t.symbol === 'USDC');
      if (wallet && token && (await wallet.balance(token)) >= units)
        return network;
    }
    return 'base';
  }

  /** A withdrawal to approve: USDC back to the Privy wallet on any of its CCTP networks (Base unless another is named). */
  async reviewWithdraw(userId: string, amount: string, to?: string) {
    const { address, value, account, network, fees } =
      await this.prepareWithdraw(userId, amount, to);
    const name = WALLET_NETWORKS.find((n) => n.key === network)!.name;
    const arrives = fromUnits(toUnits(String(value), 6) - fees.expected, 6);
    const approval: FundsApproval = {
      amount: String(value),
      network,
      checkout: {
        app: 'hyperliquid',
        walletApp: 'wallet',
        from: HYPERLIQUID_NETWORK,
        to: { key: network, name, family: 'evm', mainnet: true },
        wallet: address,
        recipient: address,
        send: { symbol: 'USDC', amount: String(value) },
        receive: { symbol: 'USDC', amount: arrives },
        fees: `Circle about ${fromUnits(fees.expected, 6)} USDC to deliver it`,
        arrives: 'in about a minute',
        route: `Back to the Privy wallet on ${name}, through Circle's CCTP. ${usd(account.withdrawable - value)} stays free to trade.`,
      },
    };
    return {
      input: approval,
      title: `Withdraw ${value} USDC from Hyperliquid to ${name}`,
      detail: [
        `Withdraw: ${value} USDC (about ${arrives} arrives after Circle's fee)`,
        `To: the Privy wallet ${address} on ${name}, in about a minute`,
      ].join('\n'),
    };
  }

  /** Withdraws to the Privy wallet only, signed by it (makbots' trading key can't). */
  async withdraw(userId: string, approved: FundsApproval) {
    const { address, value, network, fees } = await this.prepareWithdraw(
      userId,
      approved.amount,
      approved.network ?? 'arbitrum',
    );
    const name = WALLET_NETWORKS.find((n) => n.key === network)!.name;
    await this.call(() =>
      this.api.exchange(this.owner(userId, address)).sendToEvmWithData({
        token: 'USDC',
        amount: String(value),
        sourceDex: '',
        destinationRecipient: address,
        addressEncoding: 'hex',
        destinationChainId: CCTP_DOMAINS[network],
        gasLimit: WITHDRAW_GAS_LIMIT,
        data: '0x',
      }),
    );
    this.accountCache.delete(userId);
    const arrives = fromUnits(toUnits(String(value), 6) - fees.expected, 6);
    return {
      withdrawn: `${value} USDC`,
      arrives: `about ${arrives} USDC in the Privy wallet on ${name} in about a minute`,
      bridged: {
        note: `About ${arrives} USDC reaches your Privy wallet on ${name} in about a minute`,
      },
    };
  }

  private async prepareWithdraw(userId: string, amount: string, to?: string) {
    if (to && !isCctpNetwork(to))
      throw new ToolInputError(
        `Withdrawals from Hyperliquid go to ${CCTP_NETWORKS.join(', ')}, not "${to}".`,
      );
    const network: CctpNetwork = (to as CctpNetwork | undefined) ?? 'base';
    const value = Number(amount);
    if (!/^\d+(\.\d{1,6})?$/.test(amount.trim()) || !(value > 0))
      throw new ToolInputError('The amount must be a plain number, e.g. "25".');
    const fees = feesFor(
      await this.iris.fees(HYPEREVM_DOMAIN, CCTP_DOMAINS[network], false),
      0n,
      STANDARD_THRESHOLD,
    );
    if (toUnits(String(value), 6) <= fees.maxFee + 1_000_000n)
      throw new ToolInputError(
        `Withdraw more than ${fromUnits(fees.maxFee + 1_000_000n, 6)} USDC: Circle's fee to deliver it, and Hyperliquid's 1 USDC on an account's first withdrawal, come out of it.`,
      );
    const account = await this.account(userId, true);
    if (value > account.withdrawable)
      throw new ToolInputError(
        `The account has ${usd(account.withdrawable)} free to withdraw (the rest backs open positions). Nothing was withdrawn.`,
      );
    return { address: account.address, value, account, network, fees };
  }

  // ---- The trading key ----

  /**
   * An exchange client signing with makbots' trading key on the user's
   * account: the one kept, or a new one the user's wallet approves (the
   * first time, when it nears expiry, or when the wallet changed).
   */
  async trader(userId: string) {
    const account = await this.address(userId);
    const row = await this.prisma.hyperliquidAgent.findUnique({
      where: { userId },
    });
    if (
      row &&
      row.account === account &&
      row.validUntil.getTime() - Date.now() > AGENT_RENEW_MS
    )
      return this.api.exchange(
        privateKeyToAccount(this.secrets.decrypt(row.encryptedKey) as Hex),
      );
    const key = generatePrivateKey();
    const agent = privateKeyToAccount(key);
    const validUntil = new Date(Date.now() + AGENT_DAYS * DAY_MS);
    await this.call(() =>
      this.api.exchange(this.owner(userId, account)).approveAgent({
        agentAddress: agent.address,
        agentName: `${AGENT_NAME} valid_until ${validUntil.getTime()}`,
      }),
    );
    const data = {
      account,
      agentAddress: agent.address.toLowerCase(),
      encryptedKey: this.secrets.encrypt(key),
      validUntil,
    };
    await this.prisma.hyperliquidAgent.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    const exchange = this.api.exchange(agent);
    // Builder exchanges (xyz:GOLD…) take margin from the main balance: on once, best effort.
    await exchange
      .agentEnableDexAbstraction()
      .catch((error: unknown) =>
        this.logger.warn(`HIP-3 collateral not turned on: ${String(error)}`),
      );
    return exchange;
  }

  /** The account's own wallet (Privy), to sign account actions: approving the key, withdrawing. */
  private owner(userId: string, address: string): AbstractViemLocalAccount {
    return {
      address: getAddress(address),
      signTypedData: (params) => this.wallets.signTypedData(userId, params),
    };
  }

  /** The user's position on a market, or a refusal. */
  private positionOn(account: PerpAccount, market: string): PerpPosition {
    const position = account.positions.find((p) => p.market === market);
    if (!position)
      throw new ToolInputError(`There's no open position on ${market}.`);
    return position;
  }

  /** Hyperliquid's exchanges the account is looked at on: the main one, and those in the user's rules or positions. */
  private async dexesFor(userId: string): Promise<string[]> {
    const [rules, positions] = await Promise.all([
      this.prisma.perpsRules.findMany({
        where: { userId, venue: VENUE },
        select: { markets: true },
      }),
      this.prisma.perpsPosition.findMany({
        where: { userId, venue: VENUE, status: 'open' },
        select: { market: true },
      }),
    ]);
    const known = await this.dexes();
    const wanted = new Set([
      '',
      ...rules.flatMap((r) => r.markets.map(dexOf)),
      ...positions.map((p) => dexOf(p.market)),
    ]);
    return known.filter((d) => wanted.has(d));
  }

  /** Runs a Hyperliquid call: its refusals become words for the agent. */
  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const cause = (error as { cause?: unknown }).cause;
      if (
        cause instanceof ToolInputError ||
        cause instanceof IntegrationApiError
      )
        throw cause;
      if (
        error instanceof ToolInputError ||
        error instanceof IntegrationApiError
      )
        throw error;
      if (error instanceof ApiRequestError) {
        if (/does not exist|must deposit/i.test(error.message))
          throw new ToolInputError(
            `The user's Hyperliquid account isn't open yet: it opens with their first deposit (at least ${MIN_DEPOSIT_USDC} USDC, hyperliquid_deposit). (Hyperliquid said: ${error.message})`,
          );
        throw new ToolInputError(`Hyperliquid refused it: ${error.message}`);
      }
      throw new IntegrationApiError(
        502,
        `Hyperliquid couldn't be reached: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** A take profit or stop loss: reduce-only, at market once triggered. */
function triggerOrder(
  market: PerpMarket,
  isBuy: boolean,
  size: string,
  trigger: number,
  tpsl: 'tp' | 'sl',
) {
  return {
    a: market.assetId,
    b: isBuy,
    p: marketPrice(trigger, isBuy, TRIGGER_SLIPPAGE, market.szDecimals),
    s: size,
    r: true,
    t: {
      trigger: {
        isMarket: true,
        triggerPx: priceText(trigger, market.szDecimals),
        tpsl,
      },
    },
  };
}

function optionalNumber(value: string | undefined, what: string) {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  if (!(n > 0)) throw new ToolInputError(`${what} must be a number above 0.`);
  return n;
}

const startOfDayUtc = () => {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
};

/** The account as the rules need it. */
export const accountNow = (account: PerpAccount): AccountNow => ({
  positions: account.positions.map((p) => ({
    market: p.market,
    isLong: p.isLong,
    valueUsd: p.valueUsd,
  })),
  todayPnlUsd: account.todayPnlUsd,
});

/** The account in words and plain numbers, for the agent. */
/**
 * The account in numbers, for the agent and the account card: USD amounts
 * to the cent, sizes in each market's units, returnOnEquity a fraction.
 */
export function accountFigures(account: PerpAccount): PerpAccount {
  const cents = (n: number) => Math.round(n * 100) / 100;
  return {
    ...account,
    accountValue: cents(account.accountValue),
    withdrawable: cents(account.withdrawable),
    marginUsed: cents(account.marginUsed),
    todayPnlUsd: cents(account.todayPnlUsd),
    positions: account.positions.map((p) => ({
      ...p,
      valueUsd: cents(p.valueUsd),
      unrealizedPnl: cents(p.unrealizedPnl),
      marginUsed: cents(p.marginUsed),
      fundingSinceOpen: cents(p.fundingSinceOpen),
      returnOnEquity: Math.round(p.returnOnEquity * 10_000) / 10_000,
    })),
  };
}

const networkOf = (chain: {
  key: string;
  name: string;
  family: string;
  mainnet: boolean;
}) => ({
  key: chain.key,
  name: chain.name,
  family: chain.family,
  mainnet: chain.mainnet,
});

export type { PerpsRulesData };
