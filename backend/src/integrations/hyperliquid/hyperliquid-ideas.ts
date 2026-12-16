/**
 * Trade ideas from candles, found in code: setups a trader would look for
 * (a dip to buy in an uptrend, a breakout over a recent high, their mirrors
 * for shorts, the edges of a range), each with its trigger level, a stop
 * 1.5 typical moves (ATR) away and a take profit, so the agent proposes
 * numbers the candles back instead of guessing them. An idea is only a
 * strategy waiting to be started (perps-strategy.ts).
 */

import {
  STOP_ATRS,
  summarize,
  type Candle,
  type Interval,
} from './hyperliquid-candles.js';
import { priceWords } from './hyperliquid-markets.js';
import type { Trigger } from './perps-strategy.js';

export const SETUPS = [
  'dip',
  'breakout',
  'rally',
  'breakdown',
  'range_low',
  'range_high',
] as const;
export type Setup = (typeof SETUPS)[number];

/** The setup's name, for the card. */
export const SETUP_NAMES: Record<Setup, string> = {
  dip: 'Buy the dip',
  breakout: 'Breakout',
  rally: 'Sell the rally',
  breakdown: 'Breakdown',
  range_low: 'Range bottom',
  range_high: 'Range top',
};

/** Where each setup's level is: above the price or below it. */
const TRIGGER_OF: Record<Setup, Trigger> = {
  dip: 'below',
  breakout: 'above',
  rally: 'above',
  breakdown: 'below',
  range_low: 'below',
  range_high: 'above',
};

/** The markets scanned when the user's rules name none. */
export const DEFAULT_IDEA_MARKETS = ['BTC', 'ETH', 'SOL', 'xyz:GOLD'];
/** At most this many markets a scan. */
export const MAX_IDEA_MARKETS = 8;
/** An idea's level is at most this many ATRs from the price: further, and it's no setup now. */
export const MAX_DISTANCE_ATRS = 3;
/** A take profit this many times the risk (trend setups). */
export const REWARD_RISK = 2;
/** A range is a range when its high and low are at least this many ATRs apart. */
export const MIN_RANGE_ATRS = 3;

/**
 * What a setup score weighs (adding up to 1): how strong the trend behind
 * it is, its reward against its risk, and how near the price its level is
 * (a near one is likelier to be reached soon). It rates the setup, not the
 * chance it wins.
 */
export const SCORE_WEIGHTS = { trend: 0.4, rewardRisk: 0.3, nearness: 0.3 };
/** A range setup's trend part is capped: a range breaks more often than a trend turns. */
const RANGE_TREND_CAP = 0.6;

const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1);

/** How long an idea waits for its level, by candle length: a few candles' worth of moves. */
export const IDEA_HOURS: Record<Interval, number> = {
  '5m': 4,
  '15m': 12,
  '1h': 48,
  '4h': 7 * 24,
  '1d': 30 * 24,
};

export interface Idea {
  /** Unique within a scan: the market and the setup. */
  id: string;
  market: string;
  setup: Setup;
  name: string;
  side: 'long' | 'short';
  trigger: Trigger;
  triggerPrice: string;
  stopLoss: string;
  takeProfit: string;
  /** The price now (the last close). */
  price: number;
  /** How far the level is from the price, in % and in ATRs. */
  distancePercent: number;
  distanceAtrs: number;
  /** The take profit's gain over the stop's loss. */
  rewardRisk: number;
  /** Why, in words, with the numbers. */
  reason: string;
  /** How good the setup is, 0 to 100 (SCORE_WEIGHTS), and its parts, each 0 to 100. */
  score: number;
  scoreParts: { trend: number; rewardRisk: number; nearness: number };
}

/** A price as Hyperliquid takes it: five significant figures at most. */
const priceOf = (n: number) => String(Number(n.toPrecision(5)));
const round = (n: number, decimals = 2) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;

/** The ideas in a market's candles, the best scored first (none without enough candles for a trend). */
export function findIdeas(market: string, candles: Candle[]): Idea[] {
  const s = summarize(candles);
  if (!s?.atr || !s.sma20 || !s.sma50 || !s.trend) return [];
  const { close: price, atr, sma20, recentHigh, recentLow } = s;
  // In words, by its ticker: "GOLD", not "xyz:GOLD".
  const name = market.replace(/^[^:]*:/, '');
  const p = (n: number) => priceWords(Number(priceOf(n)));
  const move = `${p(atr)} (${round(s.atrPercent ?? 0)}%)`;
  const ideas: Idea[] = [];
  // The trend's strength: how far apart the 20 and 50 candle averages are, in ATRs (2 or more: strong).
  const trendStrength = clamp01(Math.abs(sma20 - s.sma50) / (2 * atr));
  // A range's: how wide it is, from 3 ATRs (just a range) to 6 (a clear one), capped.
  const rangeStrength =
    RANGE_TREND_CAP *
    clamp01((recentHigh - recentLow) / atr / MIN_RANGE_ATRS - 1);

  const add = (
    setup: Setup,
    side: 'long' | 'short',
    level: number,
    takeProfit: number,
    reason: string,
  ) => {
    const isLong = side === 'long';
    // Above the price: a buy breaking out, a short on a rally or at a range's top; below: the others.
    const trigger: Trigger = TRIGGER_OF[setup];
    if (trigger === 'above' ? level <= price : level >= price) return;
    const distance = Math.abs(level - price);
    if (distance > MAX_DISTANCE_ATRS * atr) return;
    const stop = isLong ? level - STOP_ATRS * atr : level + STOP_ATRS * atr;
    if (stop <= 0 || (isLong ? takeProfit <= level : takeProfit >= level))
      return;
    const rewardRisk = Math.abs(takeProfit - level) / (STOP_ATRS * atr);
    const parts = {
      trend: setup.startsWith('range') ? rangeStrength : trendStrength,
      // 1:1 is nothing, 3:1 or better is full.
      rewardRisk: clamp01((rewardRisk - 1) / 2),
      nearness: 1 - distance / (MAX_DISTANCE_ATRS * atr),
    };
    const score =
      SCORE_WEIGHTS.trend * parts.trend +
      SCORE_WEIGHTS.rewardRisk * parts.rewardRisk +
      SCORE_WEIGHTS.nearness * parts.nearness;
    ideas.push({
      id: `${market}:${setup}`,
      market,
      setup,
      name: SETUP_NAMES[setup],
      side,
      trigger,
      triggerPrice: priceOf(level),
      stopLoss: priceOf(stop),
      takeProfit: priceOf(takeProfit),
      price,
      distancePercent: round((distance / price) * 100),
      distanceAtrs: round(distance / atr),
      rewardRisk: round(rewardRisk, 1),
      reason,
      score: Math.round(score * 100),
      scoreParts: {
        trend: Math.round(parts.trend * 100),
        rewardRisk: Math.round(parts.rewardRisk * 100),
        nearness: Math.round(parts.nearness * 100),
      },
    });
  };

  const risk = STOP_ATRS * atr * REWARD_RISK;
  if (s.trend === 'up') {
    // Back to the 20-candle average, or half a move down if it's that close.
    const dip = Math.min(sma20, price - atr / 2);
    add(
      'dip',
      'long',
      dip,
      dip + risk,
      `${name} is in an uptrend (above its 20 and 50 candle averages). A pullback to ${p(dip)}${dip === sma20 ? ' (its 20 candle average)' : ''} is a chance to buy into it; a typical candle moves ${move}, so the stop sits 1.5 moves under the entry.`,
    );
    const top = Math.max(recentHigh, price) + atr / 10;
    add(
      'breakout',
      'long',
      top,
      top + risk,
      `${name} is in an uptrend and its recent high is ${p(recentHigh)}. Breaking above it (at ${p(top)}) would show buyers in control; a typical candle moves ${move}, so the stop sits 1.5 moves under the entry.`,
    );
  } else if (s.trend === 'down') {
    const rally = Math.max(sma20, price + atr / 2);
    add(
      'rally',
      'short',
      rally,
      rally - risk,
      `${name} is in a downtrend (below its 20 and 50 candle averages). A bounce to ${p(rally)}${rally === sma20 ? ' (its 20 candle average)' : ''} is a chance to short into it; a typical candle moves ${move}, so the stop sits 1.5 moves over the entry.`,
    );
    const floor = Math.min(recentLow, price) - atr / 10;
    add(
      'breakdown',
      'short',
      floor,
      floor - risk,
      `${name} is in a downtrend and its recent low is ${p(recentLow)}. Falling below it (at ${p(floor)}) would show sellers in control; a typical candle moves ${move}, so the stop sits 1.5 moves over the entry.`,
    );
  } else if (recentHigh - recentLow >= MIN_RANGE_ATRS * atr) {
    // Sideways in a wide enough range: buy near its floor, short near its ceiling, aim for the other side.
    const range = `between ${p(recentLow)} and ${p(recentHigh)}`;
    const low = recentLow + atr / 4;
    add(
      'range_low',
      'long',
      low,
      recentHigh - atr / 4,
      `${name} has been moving sideways ${range}. Buying near the bottom (${p(low)}) aims for the top; a typical candle moves ${move}, so the stop sits 1.5 moves under the entry, outside the range.`,
    );
    const high = recentHigh - atr / 4;
    add(
      'range_high',
      'short',
      high,
      recentLow + atr / 4,
      `${name} has been moving sideways ${range}. Shorting near the top (${p(high)}) aims for the bottom; a typical candle moves ${move}, so the stop sits 1.5 moves over the entry, outside the range.`,
    );
  }
  return ideas.sort(byScore);
}

/** Best scored first; on a tie, the nearer one. */
export const byScore = (a: Idea, b: Idea) =>
  b.score - a.score || a.distanceAtrs - b.distanceAtrs;
