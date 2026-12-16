/**
 * Rule-based perps strategies, in code: when a strategy's trigger fires,
 * where its trailing stop is, and how a paper position ends. No model call
 * on any of these paths (the agent sets the strategy up and reports on it).
 */

import { priceWords } from './hyperliquid-markets.js';

export const TRIGGERS = ['above', 'below'] as const;
export type Trigger = (typeof TRIGGERS)[number];

/** The longest a strategy may wait for its trigger. */
export const MAX_WAIT_DAYS = 90;
/** A trailing stop: from 0.1% to 50% behind the best price. */
export const TRAIL_MIN = 0.1;
export const TRAIL_MAX = 50;

/** What the agent asks for, as given. */
export type StrategyInput = {
  market: string;
  side: 'long' | 'short';
  /** Open when the price is at or above (or at or below) this. */
  trigger: Trigger;
  triggerPrice: string;
  sizeUsd: string;
  leverage: number;
  takeProfit?: string;
  stopLoss?: string;
  trailPercent?: number;
  paper?: boolean;
  /** How long it waits for its trigger, in hours (at most 90 days). */
  expiresInHours?: number;
};

/** The numbers a check needs. */
export interface StrategyNumbers {
  isLong: boolean;
  trigger: Trigger;
  triggerPrice: number;
  takeProfit?: number;
  stopLoss?: number;
  trailPercent?: number;
}

const positive = (text: string | undefined) => {
  if (text === undefined) return undefined;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : NaN;
};

/** Everything wrong with a strategy as given, against the price now, in words. */
export function strategyProblems(
  input: StrategyInput,
  price: number,
): string[] {
  const problems: string[] = [];
  const isLong = input.side === 'long';
  const level = positive(input.triggerPrice);
  const tp = positive(input.takeProfit);
  const sl = positive(input.stopLoss);
  if (!TRIGGERS.includes(input.trigger))
    problems.push('The trigger must be "above" or "below" a price.');
  if (!level || Number.isNaN(level))
    problems.push('The trigger price must be a price above 0.');
  if (Number.isNaN(tp)) problems.push('The take profit must be a price.');
  if (Number.isNaN(sl)) problems.push('The stop loss must be a price.');
  if (!(Number(input.sizeUsd) > 0))
    problems.push('Its size in USD must be above 0.');
  if (!Number.isInteger(input.leverage) || input.leverage < 1)
    problems.push('Leverage must be a whole number, at least 1x.');
  if (
    input.trailPercent !== undefined &&
    !(input.trailPercent >= TRAIL_MIN && input.trailPercent <= TRAIL_MAX)
  )
    problems.push(
      `A trailing stop must be from ${TRAIL_MIN}% to ${TRAIL_MAX}% behind the price.`,
    );
  if (
    input.expiresInHours !== undefined &&
    !(input.expiresInHours > 0 && input.expiresInHours <= MAX_WAIT_DAYS * 24)
  )
    problems.push(
      `It may wait at most ${MAX_WAIT_DAYS} days (${MAX_WAIT_DAYS * 24} hours).`,
    );
  if (level && !Number.isNaN(level)) {
    const now = priceWords(price);
    const at = priceWords(level);
    if (input.trigger === 'above' && price >= level)
      problems.push(
        `${input.market} is at ${now} now, already above the trigger level of ${at}, so the strategy would fire at once. For a breakout, set a level above ${now}; to buy on a dip, use "below" with a level under ${now}; or open the position now.`,
      );
    if (input.trigger === 'below' && price <= level)
      problems.push(
        `${input.market} is at ${now} now, already below the trigger level of ${at}, so the strategy would fire at once. To buy on a dip, set a level below ${now}; for a breakout, use "above" with a level over ${now}; or open the position now.`,
      );
    // Checked against the level: the price it opens at, about.
    if (sl && !Number.isNaN(sl) && (isLong ? sl >= level : sl <= level))
      problems.push(
        `A ${input.side}'s stop loss must be ${isLong ? 'below' : 'above'} where it opens (the trigger level, ${priceWords(level)}).`,
      );
    if (tp && !Number.isNaN(tp) && (isLong ? tp <= level : tp >= level))
      problems.push(
        `A ${input.side}'s take profit must be ${isLong ? 'above' : 'below'} where it opens (the trigger level, ${priceWords(level)}).`,
      );
  }
  return problems;
}

/** Has the price reached the trigger? */
export const triggered = (
  s: Pick<StrategyNumbers, 'trigger' | 'triggerPrice'>,
  price: number,
) =>
  s.trigger === 'above' ? price >= s.triggerPrice : price <= s.triggerPrice;

/** Where a trailing stop sits behind a best price. */
export const trailStop = (isLong: boolean, best: number, percent: number) =>
  isLong ? best * (1 - percent / 100) : best * (1 + percent / 100);

/** The stop a position starts with: the one given, else (trailing) one behind the entry. */
export function firstStop(
  s: Pick<StrategyNumbers, 'isLong' | 'stopLoss' | 'trailPercent'>,
  entry: number,
): number | undefined {
  const trail = s.trailPercent
    ? trailStop(s.isLong, entry, s.trailPercent)
    : undefined;
  if (s.stopLoss === undefined) return trail;
  if (trail === undefined) return s.stopLoss;
  // Both: the tighter one.
  return s.isLong ? Math.max(s.stopLoss, trail) : Math.min(s.stopLoss, trail);
}

/**
 * A trailing position's next state at a price: its best price so far, and
 * the stop moved with it (never back). `moved` when the stop is tighter
 * by at least `step` (a fraction of the price), so it isn't replaced on
 * every tick.
 */
export function trail(
  s: { isLong: boolean; trailPercent: number },
  state: { peak: number; stop: number },
  price: number,
  step = 0.001,
) {
  const peak = s.isLong
    ? Math.max(state.peak, price)
    : Math.min(state.peak, price);
  const wanted = trailStop(s.isLong, peak, s.trailPercent);
  const tighter = s.isLong ? wanted > state.stop : wanted < state.stop;
  const moved = tighter && Math.abs(wanted - state.stop) >= price * step;
  return { peak, stop: moved ? wanted : state.stop, moved };
}

/** A paper position at a price: whether it closes, at that price (stop loss or take profit), or null while open. */
export function paperExit(
  s: { isLong: boolean; takeProfit?: number },
  stop: number | undefined,
  price: number,
): { price: number; why: 'take profit' | 'stop loss' } | null {
  if (stop !== undefined && (s.isLong ? price <= stop : price >= stop))
    return { price, why: 'stop loss' };
  if (
    s.takeProfit !== undefined &&
    (s.isLong ? price >= s.takeProfit : price <= s.takeProfit)
  )
    return { price, why: 'take profit' };
  return null;
}

/** A position's result between two prices, before fees. */
export const pnl = (
  isLong: boolean,
  size: number,
  entry: number,
  exit: number,
) => (exit - entry) * size * (isLong ? 1 : -1);
