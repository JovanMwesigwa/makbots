/**
 * Polymarket's markets as its Gamma API answers them, mapped to makbots'
 * prediction markets (../predictions/prediction-markets.ts).
 */
import type { Event, Market } from '../predictions/prediction-markets.js';

/** A market as Polymarket's Gamma API answers it (the fields read here; several are JSON in strings). */
export interface GammaMarket {
  id: string;
  question: string;
  slug?: string;
  outcomes?: string;
  outcomePrices?: string;
  clobTokenIds?: string;
  /** "v2" markets trade by position id, not CLOB token id. */
  version?: string | null;
  positionIds?: string | string[] | null;
  volume?: string | number;
  volume24hr?: number;
  liquidityNum?: number;
  endDate?: string;
  active?: boolean;
  closed?: boolean;
  acceptingOrders?: boolean;
  bestBid?: number;
  bestAsk?: number;
  oneDayPriceChange?: number;
  groupItemTitle?: string;
  description?: string;
  orderMinSize?: number;
  /** A game's market: "moneyline" (who wins), "spreads", "totals"… */
  sportsMarketType?: string | null;
  /** "resolved" once decided and paid (outcomePrices are then the payouts). */
  resolutionStatus?: string | null;
  umaResolutionStatus?: string | null;
}

export interface GammaEvent {
  id: string;
  slug?: string;
  title: string;
  endDate?: string;
  volume?: number;
  volume24hr?: number;
  closed?: boolean;
  markets?: GammaMarket[];
  /** A game's sides, with Polymarket's colour and logo for each. */
  teams?: {
    name?: string;
    alias?: string | null;
    abbreviation?: string | null;
    color?: string | null;
    logo?: string | null;
  }[];
}

const list = (text: string | string[] | null | undefined): string[] => {
  if (Array.isArray(text)) return text.map(String);
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

const num = (v: string | number | undefined) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** A market's outcomes, prices and state, from Gamma's answer. */
export function marketOf(m: GammaMarket): Market {
  const names = list(m.outcomes);
  const prices = list(m.outcomePrices).map(Number);
  const tokens = list(m.clobTokenIds);
  const positions = m.version === 'v2' ? list(m.positionIds) : [];
  const outcomes = names.map((name, i) => ({
    name,
    price: Number.isFinite(prices[i]) ? prices[i] : 0,
    tokenId: tokens[i] ?? '',
    assetId: positions[i] ?? tokens[i] ?? '',
  }));
  const closed = m.closed === true;
  // Decided when it's closed and one outcome is priced at 1 (paid in full),
  // or Polymarket says it's resolved with prices that add up to 1: the
  // payouts, a 50-50 split included. A closed market still waiting for its
  // result shows its last prices (0.97 and 0.03), which aren't payouts.
  const won = closed ? outcomes.find((o) => o.price >= 0.999) : undefined;
  const resolved =
    closed &&
    [m.resolutionStatus, m.umaResolutionStatus].includes('resolved') &&
    Math.abs(outcomes.reduce((sum, o) => sum + o.price, 0) - 1) < 0.01;
  const payouts =
    won || resolved
      ? outcomes.map((o) => (won ? (o === won ? 1 : 0) : o.price))
      : null;
  return {
    id: String(m.id),
    question: m.question,
    slug: m.slug ?? null,
    label: m.groupItemTitle?.trim() || null,
    outcomes,
    volumeUsd: Math.round(num(m.volume)),
    volume24hUsd: Math.round(num(m.volume24hr)),
    liquidityUsd: Math.round(num(m.liquidityNum)),
    dayChange:
      typeof m.oneDayPriceChange === 'number' ? m.oneDayPriceChange : null,
    endDate: m.endDate ?? null,
    closed,
    acceptingOrders: !closed && m.acceptingOrders !== false,
    minShares: num(m.orderMinSize),
    winner: won?.name ?? null,
    payouts,
    kind: m.sportsMarketType?.trim() || null,
    rules: m.description?.trim() || null,
  };
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * An event and its open markets: a game's with who wins it first (then the
 * busiest), any other's likeliest first (the first outcome's price).
 */
export function eventOf(e: GammaEvent, most = 8): Event {
  const open = (e.markets ?? [])
    .map(marketOf)
    .filter((m) => !m.closed && m.outcomes.length);
  const game = open.some((m) => m.kind === 'moneyline');
  const markets = open
    .sort((a, b) =>
      game
        ? Number(b.kind === 'moneyline') - Number(a.kind === 'moneyline') ||
          b.volume24hUsd - a.volume24hUsd
        : (b.outcomes[0]?.price ?? 0) - (a.outcomes[0]?.price ?? 0),
    )
    .slice(0, most);
  return {
    id: String(e.id),
    slug: e.slug ?? null,
    title: e.title,
    endDate: e.endDate ?? null,
    volumeUsd: Math.round(num(e.volume)),
    volume24hUsd: Math.round(num(e.volume24hr)),
    marketCount: open.length,
    teams: (e.teams ?? []).flatMap((t) =>
      t.name
        ? [
            {
              name: t.name,
              alias: t.alias?.trim() || null,
              color: HEX.test(t.color ?? '') ? t.color! : null,
              // Only Polymarket's own images.
              logo: t.logo?.startsWith('https://polymarket-upload.s3.')
                ? t.logo
                : null,
            },
          ]
        : [],
    ),
    markets,
  };
}
