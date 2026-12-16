/**
 * Price history (candles) and what traders read from it, worked out in code
 * so the agent quotes numbers instead of guessing: how far the market
 * normally moves (ATR), the trend, recent highs and lows, and stops sized
 * to that movement.
 */

export const INTERVALS = ['5m', '15m', '1h', '4h', '1d'] as const;
export type Interval = (typeof INTERVALS)[number];

export const INTERVAL_MS: Record<Interval, number> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

/** How many candles by default, and at most. */
export const DEFAULT_CANDLES = 100;
export const MAX_CANDLES = 300;
/** ATR's usual length, and how many candles "recent" highs and lows cover. */
export const ATR_PERIOD = 14;
export const RECENT = 20;
/** A stop this many ATRs away: outside the market's normal noise. */
export const STOP_ATRS = 1.5;

export interface Candle {
  /** Opening time, ms since epoch. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Volume, in the market's units. */
  v: number;
}

const round = (n: number, sig = 6) => Number(n.toPrecision(sig));

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Average true range over the last `period` candles (Wilder's): how far a candle normally moves. */
export function atr(candles: Candle[], period = ATR_PERIOD): number | null {
  if (candles.length < period + 1) return null;
  const ranges = candles
    .slice(1)
    .map((k, i) =>
      Math.max(
        k.h - k.l,
        Math.abs(k.h - candles[i].c),
        Math.abs(k.l - candles[i].c),
      ),
    );
  let value = mean(ranges.slice(0, period));
  for (const r of ranges.slice(period))
    value = (value * (period - 1) + r) / period;
  return value;
}

/** Simple moving average of the closes over the last `n` candles. */
export function sma(candles: Candle[], n: number): number | null {
  return candles.length >= n ? mean(candles.slice(-n).map((k) => k.c)) : null;
}

/** What the candles say, in numbers: for the agent, and the card. */
export function summarize(candles: Candle[]) {
  if (!candles.length) return null;
  const first = candles[0];
  const last = candles.at(-1)!;
  const recent = candles.slice(-RECENT);
  const range = atr(candles);
  const fast = sma(candles, 20);
  const slow = sma(candles, 50);
  // Up or down when the close and the 20-candle average agree against the 50; else sideways.
  const trend =
    fast === null || slow === null
      ? null
      : last.c > fast && fast > slow
        ? 'up'
        : last.c < fast && fast < slow
          ? 'down'
          : 'sideways';
  return {
    close: last.c,
    changePercent: round(((last.c - first.o) / first.o) * 100, 3),
    high: Math.max(...candles.map((k) => k.h)),
    low: Math.min(...candles.map((k) => k.l)),
    recentHigh: Math.max(...recent.map((k) => k.h)),
    recentLow: Math.min(...recent.map((k) => k.l)),
    ...(range !== null && {
      atr: round(range),
      atrPercent: round((range / last.c) * 100, 3),
      // Stops outside the normal noise, from the last close.
      stopForLong: round(last.c - STOP_ATRS * range),
      stopForShort: round(last.c + STOP_ATRS * range),
    }),
    ...(fast !== null && { sma20: round(fast) }),
    ...(slow !== null && { sma50: round(slow) }),
    ...(trend && { trend }),
  };
}
