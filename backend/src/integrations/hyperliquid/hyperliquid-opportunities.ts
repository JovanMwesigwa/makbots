/**
 * The morning look across Hyperliquid (hyperliquid_opportunities), in
 * code: which markets to scan (the busiest, and the user's own), the
 * market's mood from their trends, and the markets worth watching for
 * their day's move or crowded funding. The setups themselves come from
 * hyperliquid-ideas.ts.
 */

import type { PerpMarket } from './hyperliquid-markets.js';

/** How many of the busiest markets a scan covers, and the least they trade in a day. */
export const OPPORTUNITY_MARKETS = 16;
export const MIN_VOLUME_USD = 1_000_000;
/** The least a market trades in a day to be worth watching: wild moves on thin markets are noise. */
export const WATCH_MIN_VOLUME_USD = 25_000_000;
/** How many opportunities the brief leads with, and markets it lists to watch. */
export const TOP_OPPORTUNITIES = 3;
export const WATCH_COUNT = 4;
/** A day's move worth noting, in %. */
export const BIG_MOVE_PERCENT = 3;
/** Hourly funding worth noting, in % (0.005%/h is about 44% a year, against a usual 0.00125%). */
export const CROWDED_FUNDING_PERCENT = 0.005;

/** 'up', 'down' or 'sideways' (summarize), or null without enough candles. */
type Trend = string | null;

const round = (n: number, decimals = 2) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;

const changeOf = (m: PerpMarket) =>
  m.prevDayPx ? ((m.markPx - m.prevDayPx) / m.prevDayPx) * 100 : 0;

/** The markets to scan: the busiest by the day's volume, then the user's own (named in their rules) not among them. */
export function universe(
  markets: PerpMarket[],
  own: string[] = [],
  count = OPPORTUNITY_MARKETS,
): string[] {
  const busiest = markets
    .filter((m) => m.markPx > 0 && (m.dayVolumeUsd ?? 0) >= MIN_VOLUME_USD)
    .sort((a, b) => (b.dayVolumeUsd ?? 0) - (a.dayVolumeUsd ?? 0))
    .slice(0, count)
    .map((m) => m.name);
  const names = new Map(busiest.map((n) => [n.toLowerCase(), n]));
  for (const name of own) {
    const found = markets.find(
      (m) => m.name.toLowerCase() === name.toLowerCase(),
    );
    if (found && !names.has(found.name.toLowerCase()))
      names.set(found.name.toLowerCase(), found.name);
  }
  return [...names.values()];
}

/** The market's mood: how many scanned markets trend up, down or sideways, and which way most do. */
export function moodOf(trends: Trend[]) {
  const up = trends.filter((t) => t === 'up').length;
  const down = trends.filter((t) => t === 'down').length;
  const sideways = trends.filter((t) => t === 'sideways').length;
  const read = up + down + sideways;
  const lean =
    !read || Math.max(up, down) / read < 0.5
      ? 'mixed'
      : up > down
        ? 'up'
        : 'down';
  return { up, down, sideways, scanned: trends.length, lean } as const;
}

export interface Watch {
  market: string;
  price: number;
  change24hPercent: number;
  fundingHourlyPercent: number;
  trend: Trend;
  /** Why it's worth a look, in words. */
  why: string[];
}

/** Markets worth watching: a big move today, or funding that shows one side crowded; the most notable first. */
export function watchList(
  markets: PerpMarket[],
  trends: Map<string, Trend>,
  count = WATCH_COUNT,
): Watch[] {
  return markets
    .filter(
      (m) => m.markPx > 0 && (m.dayVolumeUsd ?? 0) >= WATCH_MIN_VOLUME_USD,
    )
    .map((m) => {
      const change = changeOf(m);
      const funding = (m.funding ?? 0) * 100;
      const why: string[] = [];
      if (Math.abs(change) >= BIG_MOVE_PERCENT)
        why.push(
          `${change > 0 ? 'Up' : 'Down'} ${round(Math.abs(change), 1)}% in 24 hours`,
        );
      if (Math.abs(funding) >= CROWDED_FUNDING_PERCENT)
        why.push(
          funding > 0
            ? `Longs are crowded: they pay shorts ${round(funding, 4)}% an hour`
            : `Shorts are crowded: they pay longs ${round(-funding, 4)}% an hour`,
        );
      // How notable: the move and the funding against their thresholds.
      const weight =
        Math.abs(change) / BIG_MOVE_PERCENT +
        Math.abs(funding) / CROWDED_FUNDING_PERCENT;
      return {
        weight,
        watch: {
          market: m.name,
          price: m.markPx,
          change24hPercent: round(change),
          fundingHourlyPercent: round(funding, 5),
          trend: trends.get(m.name) ?? null,
          why,
        },
      };
    })
    .filter((w) => w.watch.why.length)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, count)
    .map((w) => w.watch);
}
