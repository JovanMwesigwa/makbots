/**
 * Polymarket's markets as makbots reads them, in code: a market's outcomes
 * and their prices (each the chance the market gives it, 0 to 1), whether
 * it's decided and which outcome won, and paper fills walked through the
 * real order book (so a paper bet pays what a real one would).
 */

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

/** A side in a game, as the card shows it: its name and Polymarket's colour and logo for it. */
export interface Team {
  name: string;
  alias: string | null;
  color: string | null;
  logo: string | null;
}

export interface Outcome {
  name: string;
  /** The market's price for it: the chance it gives it, 0 to 1. */
  price: number;
  tokenId: string;
  /** What an order names: the token id, or a v2 market's position id. */
  assetId: string;
}

export interface Market {
  id: string;
  question: string;
  slug: string | null;
  /** In a multi-outcome event, this market's own label ("50+ bps", "Le Pen"). */
  label: string | null;
  outcomes: Outcome[];
  volumeUsd: number;
  volume24hUsd: number;
  liquidityUsd: number;
  /** The day's move in the first outcome's price (0.05 = 5 points). */
  dayChange: number | null;
  endDate: string | null;
  /** Trading has stopped: decided, or waiting to be. */
  closed: boolean;
  /** The order book takes orders now. */
  acceptingOrders: boolean;
  /** The smallest order, in shares. */
  minShares: number;
  /** The outcome that won, once decided (its price 1); null for a split (50-50) result. */
  winner: string | null;
  /** Once decided: what a share of each outcome paid, in their order (1 and 0, or 0.5 and 0.5 for a 50-50); null until then. */
  payouts: number[] | null;
  /** A game's market: "moneyline" (who wins the game), "spreads", "totals"…; null outside sports. */
  kind: string | null;
}

export interface Event {
  id: string;
  slug: string | null;
  title: string;
  endDate: string | null;
  volumeUsd: number;
  volume24hUsd: number;
  /** How many open markets it has (a game: dozens; only some are listed). */
  marketCount: number;
  /** A game's sides (empty outside sports). */
  teams: Team[];
  /** Its open markets: a game's winner first, others likeliest first. */
  markets: Market[];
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

/** What a share of this outcome paid once the market was decided (1 won, 0 lost, 0.5 a split), or null until then. */
export function payoutOf(market: Market, outcome: string): number | null {
  if (!market.payouts) return null;
  const i = market.outcomes.findIndex(
    (o) => o.name.toLowerCase() === outcome.trim().toLowerCase(),
  );
  return i < 0 ? null : (market.payouts[i] ?? 0);
}

/** How a decided market came out, in words: "Yes", or "as a split (Yes 50¢, No 50¢ a share)". */
export function resultWords(market: Market): string {
  if (market.winner) return market.winner;
  const parts = (market.payouts ?? []).map(
    (p, i) => `${market.outcomes[i]?.name} ${Math.round(p * 100)}¢`,
  );
  return `as a split (${parts.join(', ')} a share)`;
}

/** What a decided bet did, in words: won, lost, or was paid part (a split). */
export function betResult(pay: number): 'won' | 'lost' | 'split' {
  return pay >= 0.999 ? 'won' : pay <= 0 ? 'lost' : 'split';
}

/** The outcome named, any case; null if there's none. */
export const outcomeNamed = (market: Market, name: string) =>
  market.outcomes.find(
    (o) => o.name.toLowerCase() === name.trim().toLowerCase(),
  ) ?? null;

/** An order book side's level, as the CLOB answers it. */
export interface BookLevel {
  price: string;
  size: string;
}

export interface Fill {
  /** Shares bought or sold, at an average price, for this many dollars. */
  shares: number;
  avgPrice: number;
  usd: number;
  /** The book ran out before the whole amount filled. */
  partial: boolean;
  /** The worst price it reached (the last level it took from); 0 with no fill. */
  worstPrice: number;
}

/**
 * A buy of `usd` dollars walked through the asks, cheapest first: the
 * shares it gets and their average price, as a market order would fill.
 */
export function buyFill(asks: BookLevel[], usd: number): Fill {
  const levels = asks
    .map((l) => ({ price: Number(l.price), size: Number(l.size) }))
    .filter((l) => l.price > 0 && l.size > 0)
    .sort((a, b) => a.price - b.price);
  let left = usd;
  let shares = 0;
  let worstPrice = 0;
  for (const l of levels) {
    if (left <= 1e-9) break;
    const take = Math.min(l.size, left / l.price);
    shares += take;
    left -= take * l.price;
    worstPrice = l.price;
  }
  const spent = usd - Math.max(left, 0);
  return {
    shares,
    avgPrice: shares ? spent / shares : 0,
    usd: spent,
    partial: left > 1e-6,
    worstPrice,
  };
}

/** A sale of `shares` walked through the bids, best first: what it brings and its average price. */
export function sellFill(bids: BookLevel[], shares: number): Fill {
  const levels = bids
    .map((l) => ({ price: Number(l.price), size: Number(l.size) }))
    .filter((l) => l.price > 0 && l.size > 0)
    .sort((a, b) => b.price - a.price);
  let left = shares;
  let usd = 0;
  let worstPrice = 0;
  for (const l of levels) {
    if (left <= 1e-9) break;
    const take = Math.min(l.size, left);
    usd += take * l.price;
    left -= take;
    worstPrice = l.price;
  }
  const sold = shares - Math.max(left, 0);
  return {
    shares: sold,
    avgPrice: sold ? usd / sold : 0,
    usd,
    partial: left > 1e-6,
    worstPrice,
  };
}

/** A price as a chance, in words: 0.625 → "62.5%". */
export const chance = (price: number) =>
  `${Number((price * 100).toFixed(price < 0.01 || price > 0.99 ? 2 : 1))}%`;

/** Dollars, in words. */
export const dollars = (n: number) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** An event worth a look, and why, in words. */
export type Opportunity = Event & { why: string[] };

const HOUR = 3_600_000;

/** Hours or days, in words: 5 → "5 hours", 50 → "2 days". */
const timeLeft = (hours: number) =>
  hours < 1
    ? 'under an hour'
    : hours < 48
      ? `${Math.round(hours)} hour${Math.round(hours) === 1 ? '' : 's'}`
      : `${Math.round(hours / 24)} days`;

/** A market's name in an event: its own label, or the question. */
const nameIn = (m: Market) => m.label ?? m.question;

/**
 * Prediction markets worth a look, picked in code from the most traded
 * open events: odds that moved a lot today, a market decided within
 * three days that's still open, a near coin flip with real money on it,
 * and the busiest today. Each comes with why, in words; the likeliest
 * reasons first, at most `limit`.
 */
export function opportunitiesOf(
  events: Event[],
  limit: number,
  now = Date.now(),
): Opportunity[] {
  const busiest = new Set(
    [...events]
      .sort((a, b) => b.volume24hUsd - a.volume24hUsd)
      .slice(0, 3)
      .map((e) => e.id),
  );
  const scored = events.flatMap((e) => {
    const why: string[] = [];
    let score = 0;
    const lead = e.markets[0];
    if (!lead) return [];
    const yes = lead.outcomes[0];
    // The biggest move today among its markets.
    const moved = [...e.markets]
      .filter((m) => m.dayChange !== null)
      .sort((a, b) => Math.abs(b.dayChange!) - Math.abs(a.dayChange!))[0];
    if (moved && Math.abs(moved.dayChange!) >= 0.05) {
      const points = Math.round(moved.dayChange! * 100);
      why.push(
        `${e.markets.length > 1 ? `${nameIn(moved)}: odds` : 'Odds'} ${points > 0 ? 'up' : 'down'} ${Math.abs(points)} points today, to ${chance(moved.outcomes[0]?.price ?? 0)}`,
      );
      score += Math.min(Math.abs(moved.dayChange!) * 10, 3);
    }
    const end = e.endDate ?? lead.endDate;
    const hours = end ? (Date.parse(end) - now) / HOUR : NaN;
    if (
      hours > 0 &&
      hours <= 72 &&
      yes &&
      yes.price >= 0.15 &&
      yes.price <= 0.85
    ) {
      why.push(
        `Decided in ${timeLeft(hours)}, still open: ${yes.name === 'Yes' ? nameIn(lead) : yes.name} at ${chance(yes.price)}`,
      );
      score += 1.2;
    }
    if (
      lead.outcomes.length === 2 &&
      yes &&
      yes.price >= 0.4 &&
      yes.price <= 0.6 &&
      lead.volume24hUsd >= 10_000
    ) {
      why.push(
        `A near coin flip: ${lead.outcomes.map((o) => `${o.name} ${chance(o.price)}`).join(', ')}`,
      );
      score += 0.8;
    }
    if (busiest.has(e.id)) {
      why.push(
        `Among the most traded today ($${Math.round(e.volume24hUsd).toLocaleString('en-US')})`,
      );
      score += 0.5;
    }
    return why.length ? [{ event: { ...e, why }, score }] : [];
  });
  return scored
    .sort(
      (a, b) =>
        b.score - a.score || b.event.volume24hUsd - a.event.volume24hUsd,
    )
    .slice(0, limit)
    .map((s) => s.event);
}
