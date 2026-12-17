/**
 * Limitless's markets as its API answers them, mapped to makbots'
 * prediction markets (../predictions/prediction-markets.ts). A Limitless
 * market is a Yes/No market (an "Up or Down" one: Up/Down); a group
 * (a match: home, draw, away) is an event whose markets are its own Yes/No
 * ones. Ids are slugs.
 */
import type {
  BookLevel,
  Event,
  Market,
} from '../predictions/prediction-markets.js';
import type { OrderBook } from '../predictions/prediction-venue.js';

/** A market as Limitless answers it (the fields read here). */
export interface LimitlessMarket {
  id: number;
  slug: string;
  title: string;
  proxyTitle?: string | null;
  /** CREATED, DRAFTED, FUNDED (trading), LOCKED, RESOLVED. */
  status: string;
  expired?: boolean;
  /** Epoch ms. */
  expirationTimestamp?: number;
  /** "single", or "group" (a group, and each of its markets). */
  marketType?: string;
  /** "clob" (an order book), "amm" (no book), "group". */
  tradeType?: string;
  /** Yes then No: 0 to 1 on a CLOB market, 0 to 100 on an AMM one. */
  prices?: number[];
  tokens?: { yes: string; no: string };
  /** 0 Yes, 1 No once resolved; null unresolved or a split. */
  winningOutcomeIndex?: number | null;
  /** Once resolved: each outcome's share of the payout ([1, 0], [50, 50]…). */
  payoutNumerators?: number[] | null;
  volumeFormatted?: string;
  automationType?: string;
  orderInGroup?: number;
  /** How it's decided, in Limitless's words. */
  description?: string | null;
  /** A group's market, fetched on its own: its group's slug. */
  groupSlug?: string | null;
  /** A group's markets. */
  markets?: LimitlessMarket[];
  properties?: { propertyKeySlug?: string; value?: string[] }[];
  /** Its condition in the Conditional Tokens contract: redeeming it. */
  conditionId?: string | null;
  /** The contracts its orders go through (a market's, not a group's). */
  venue?: {
    exchange?: string;
    adapter?: string | null;
    feeModule?: string | null;
    feeModuleType?: string | null;
  } | null;
}

/** An order book as Limitless answers it: the Yes side, sizes in millionths of a share. */
export interface LimitlessBook {
  bids?: { price: number; size: number }[];
  asks?: { price: number; size: number }[];
}

/** Shares are counted in millionths. */
const SHARE = 1_000_000;

/** Its "domain" (sport, crypto, politics, finance…). */
export const domainsOf = (m: LimitlessMarket): string[] =>
  (m.properties ?? []).flatMap((p) =>
    p.propertyKeySlug === 'domain' ? (p.value ?? []) : [],
  );

/** Its two outcomes' names: Up and Down for an up-or-down market, else Yes and No. */
const namesOf = (m: LimitlessMarket, group?: LimitlessMarket) =>
  /\bup or down\b/i.test(group?.title ?? m.title)
    ? ['Up', 'Down']
    : ['Yes', 'No'];

/** Whether an outcome's name is the market's first (Yes, Up). */
export const isFirst = (outcome: string) => /^(yes|up)$/i.test(outcome.trim());

/** Trading on its order book now. */
export const isOpen = (m: LimitlessMarket, now = Date.now()) =>
  m.status === 'FUNDED' &&
  !m.expired &&
  m.tradeType !== 'amm' &&
  !(m.expirationTimestamp && m.expirationTimestamp <= now);

const num = (v: string | number | undefined | null) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** A market's outcomes, prices and state; a group's market is named in its group ("Match: Sevilla"). */
export function marketOf(
  m: LimitlessMarket,
  group?: LimitlessMarket,
  now = Date.now(),
): Market {
  const names = namesOf(m, group);
  const scale = m.tradeType === 'amm' ? 100 : 1;
  const tokens = [m.tokens?.yes ?? '', m.tokens?.no ?? ''];
  const outcomes = names.map((name, i) => ({
    name,
    price: num(m.prices?.[i]) / scale,
    tokenId: tokens[i],
    assetId: tokens[i],
  }));
  const resolved = m.status === 'RESOLVED';
  // Decided: what each outcome paid, from the payout's shares (a 50-50 split
  // too), or the winner's index when that's all there is.
  const shares = m.payoutNumerators?.map(num) ?? [];
  const total = shares.reduce((t, n) => t + n, 0);
  const payouts = !resolved
    ? null
    : total > 0 && shares.length === outcomes.length
      ? shares.map((n) => n / total)
      : typeof m.winningOutcomeIndex === 'number'
        ? outcomes.map((_, i) => (i === m.winningOutcomeIndex ? 1 : 0))
        : null;
  const winner = payouts?.findIndex((p) => p >= 0.999) ?? -1;
  const open = isOpen(m, now);
  return {
    id: m.slug,
    question: group ? `${group.title}: ${m.proxyTitle ?? m.title}` : m.title,
    slug: m.slug,
    label: group ? (m.proxyTitle ?? m.title) : null,
    outcomes,
    volumeUsd: Math.round(num(m.volumeFormatted)),
    // Limitless gives no day's volume or move.
    volume24hUsd: 0,
    liquidityUsd: 0,
    dayChange: null,
    endDate: m.expirationTimestamp
      ? new Date(m.expirationTimestamp).toISOString()
      : null,
    closed: !open,
    acceptingOrders: open,
    minShares: 0,
    winner: winner >= 0 ? outcomes[winner].name : null,
    payouts,
    kind: null,
    rules: m.description?.trim() || group?.description?.trim() || null,
  };
}

/**
 * A market or a group as an event: a group's open markets (a match's in
 * its own order: home, away, draw; others likeliest first), a market alone
 * as the event's one market. Null when nothing in it is open.
 */
export function eventOf(
  m: LimitlessMarket,
  most = 8,
  now = Date.now(),
): Event | null {
  const group = m.marketType === 'group' && m.markets?.length ? m : null;
  const markets = group
    ? [...group.markets!]
        .filter((s) => isOpen(s, now))
        .sort((a, b) =>
          group.automationType === 'sports'
            ? num(a.orderInGroup) - num(b.orderInGroup)
            : num(b.prices?.[0]) - num(a.prices?.[0]),
        )
        .slice(0, most)
        .map((s) => marketOf(s, group, now))
    : isOpen(m, now)
      ? [marketOf(m, undefined, now)]
      : [];
  if (!markets.length) return null;
  return {
    id: m.slug,
    slug: m.slug,
    title: m.title,
    endDate: m.expirationTimestamp
      ? new Date(m.expirationTimestamp).toISOString()
      : null,
    volumeUsd: Math.round(num(m.volumeFormatted)),
    volume24hUsd: 0,
    marketCount: group
      ? group.markets!.filter((s) => isOpen(s, now)).length
      : 1,
    teams: [],
    markets,
  };
}

/**
 * An outcome's order book from the market's (its Yes side, as Limitless
 * gives it): the first outcome's as it is; the second's mirrored, a Yes bid
 * at p being a No ask at 1 − p.
 */
export function bookOf(book: LimitlessBook, first: boolean): OrderBook {
  const level = (price: number, size: number): BookLevel => ({
    price: String(price),
    size: String(size / SHARE),
  });
  const bids = book.bids ?? [];
  const asks = book.asks ?? [];
  if (first)
    return {
      bids: bids.map((l) => level(l.price, l.size)),
      asks: asks.map((l) => level(l.price, l.size)),
    };
  const flip = (p: number) => Math.round((1 - p) * 1e6) / 1e6;
  return {
    bids: asks.map((l) => level(flip(l.price), l.size)),
    asks: bids.map((l) => level(flip(l.price), l.size)),
  };
}
