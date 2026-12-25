/**
 * A trading session's book, in code: its limits, paper fills, and what its
 * money adds up to (equity, realised and open profit, fees, margin). Pure
 * functions, so the executor, the agents' tools and the overview all agree.
 * No model call on any of these: the agents decide what to trade, this
 * decides whether a trade fits the session, and how a paper one fills.
 */

import type { PerpMarket } from '../integrations/hyperliquid/hyperliquid-markets.js';
import { pnl } from '../integrations/hyperliquid/perps-strategy.js';

export const SESSION_MODES = ['paper', 'live'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

/** What each agent does in a session (the user picks one per member). */
export const SESSION_ROLES = ['scout', 'analyst', 'risk', 'trader'] as const;
export type SessionRole = (typeof SESSION_ROLES)[number];

export const ROLE_NAMES: Record<SessionRole, string> = {
  scout: 'Scout',
  analyst: 'Analyst',
  risk: 'Risk manager',
  trader: 'Trader',
};

/** The session's limits, all set by the user when they start it. */
export interface SessionRules {
  /** The markets it may trade (Hyperliquid names: "BTC", "xyz:GOLD"). */
  markets: string[];
  /** The most leverage on any trade. */
  maxLeverage: number;
  /**
   * The most a trade may lose, as a share of its margin: every trade has a
   * stop at or inside it (e.g. 12: a 5x long stops 2.4% under its entry).
   */
  stopLossPercent: number;
  /** How many positions may be open at once. */
  maxOpenPositions: number;
  /** The most of the budget any one trade's margin may use. */
  maxTradePercent: number;
  /** The session stops and closes everything once it's down this much. */
  maxDrawdownPercent: number;
  /**
   * How much risk the team may take, 0 (careful) to 100 (aggressive):
   * caps what a trade may lose at its stop, keeps it out of markets
   * swinging too hard, and (low) out of trades against the trend. See
   * riskGuards. Unset (older sessions, templates): none of these.
   */
  riskLevel?: number;
}

/**
 * What a risk level allows, in code: the most a trade may lose at its
 * stop (% of the budget), the most an hourly candle may normally swing
 * (ATR as % of the price; null: any), and whether a trade must go with
 * the hourly trend (or sideways). The form's presets (client) stay
 * inside these: a preset's per trade times its stop is under the cap.
 */
export function riskGuards(level: number) {
  return {
    maxLossPercent: round(2 + level * 0.13),
    maxAtrPercent: level >= 80 ? null : round(1 + level * 0.025),
    withTrendOnly: level < 40,
  };
}

/** The risk level in a few words: how the agents should play it. */
export function riskWords(level: number): string {
  return level < 25
    ? 'very careful: only clear, calm setups with the trend; small, and pass when in doubt'
    : level < 50
      ? 'careful: setups with the trend, sized modestly; skip wild markets'
      : level < 75
        ? 'balanced: trade good setups either way, size them sensibly'
        : 'aggressive: take strong setups in fast markets, bigger and with more leverage, within the limits';
}

/** What a market's hourly candles say, for the risk checks (null: not known). */
export interface MarketRead {
  atrPercent: number | null;
  trend: 'up' | 'down' | 'sideways' | null;
}

/**
 * What keeps a trade out at the session's risk level, in words for the
 * agent: its loss at the stop over the cap, a market swinging too hard,
 * or (careful levels) a trade against the trend. No level: nothing.
 */
export function riskProblems(
  rules: SessionRules,
  budgetUsd: number,
  ask: OpenAsk,
  read: MarketRead | null,
): string[] {
  if (rules.riskLevel === undefined) return [];
  const level = rules.riskLevel;
  const guard = riskGuards(level);
  const problems: string[] = [];
  const isLong = ask.side === 'long';
  if (ask.marginUsd > 0 && ask.leverage >= 1 && ask.price > 0) {
    const stop = stopFor(rules, isLong, ask.price, ask.leverage, ask.stopLoss);
    const lossUsd =
      ask.marginUsd * ask.leverage * (Math.abs(ask.price - stop) / ask.price);
    const capUsd = (budgetUsd * guard.maxLossPercent) / 100;
    if (lossUsd > capUsd + 0.005)
      problems.push(
        `At this session's risk level (${level}%), a trade may lose at most $${round(capUsd)} at its stop (${guard.maxLossPercent}% of the budget): this one could lose $${round(lossUsd)}. Make it smaller or tighten its stop.`,
      );
  }
  if (
    guard.maxAtrPercent !== null &&
    read?.atrPercent != null &&
    read.atrPercent > guard.maxAtrPercent
  )
    problems.push(
      `${ask.market} is swinging too hard for this session's risk level (${level}%): its hourly candles move ${round(read.atrPercent)}% on average, the most allowed is ${guard.maxAtrPercent}%.`,
    );
  if (guard.withTrendOnly && read?.trend === (isLong ? 'down' : 'up'))
    problems.push(
      `At this session's risk level (${level}%) trades go with the trend: ${ask.market}'s hourly trend is ${read?.trend}, so no ${ask.side}.`,
    );
  return problems;
}

/** The ranges each limit must be in. */
export const RULE_LIMITS = {
  maxLeverage: [1, 50],
  stopLossPercent: [1, 90],
  maxOpenPositions: [1, 10],
  maxTradePercent: [5, 100],
  maxDrawdownPercent: [5, 100],
} as const satisfies Record<string, readonly [number, number]>;

/**
 * What each role is there to do, as the session's form fills it in when a
 * role is picked: the user can change it for each agent (TradingSession.briefs).
 */
export const ROLE_BRIEFS: Record<SessionRole, string> = {
  scout:
    'Find where to trade. Scan all of Hyperliquid for the markets that are busy, moving or crowded right now, add the best few to the session for the analyst, and drop the ones that have gone quiet. Say why.',
  analyst:
    'Find the trades. Read the markets, then bring the trader a setup with entry, stop, target and why, or set a watch on a level that is not there yet. Say so when nothing is worth it.',
  risk: 'Protect the budget. Review every trade the trader proposes: approve it, make it smaller or tighten its stop, or reject it with a reason. Watch the open positions and cut what is going wrong.',
  trader:
    "Decide and execute. Weigh the analyst's setups, propose the trades worth taking to the risk manager, and manage what is open: move stops, take profit, close. Say why in a sentence.",
};
/** The most markets a session trades at once (the scout adds and drops within it). */
export const MAX_SESSION_MARKETS = 12;
/** A market the scout adds must trade at least this much a day: enough to get in and out. */
export const SCOUT_MIN_VOLUME_USD = 5_000_000;
/** A day's move that makes a market worth the scout's look, in %. */
export const SPOT_MOVE_PERCENT = 5;
/** Hourly funding that makes one worth a look, in % (about 44% a year). */
export const SPOT_FUNDING_PERCENT = 0.005;

export interface Spot {
  market: string;
  /** How notable: the move and the funding against their thresholds. */
  weight: number;
  /** In words, for the scout: the move, the funding, the day's volume. */
  why: string;
}

/**
 * The liquid markets notable right now (a big day's move or crowded
 * funding), most notable first: what the scout's lookout watches for.
 */
export function notableMarkets(markets: PerpMarket[]): Spot[] {
  return markets
    .filter(
      (m) =>
        m.markPx > 0 &&
        !!m.prevDayPx &&
        (m.dayVolumeUsd ?? 0) >= SCOUT_MIN_VOLUME_USD,
    )
    .map((m) => {
      const change = ((m.markPx - m.prevDayPx!) / m.prevDayPx!) * 100;
      const funding = (m.funding ?? 0) * 100;
      const why: string[] = [];
      if (Math.abs(change) >= SPOT_MOVE_PERCENT)
        why.push(
          `${change > 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(1)}% in 24 hours`,
        );
      if (Math.abs(funding) >= SPOT_FUNDING_PERCENT)
        why.push(
          `funding ${funding > 0 ? '+' : ''}${funding.toFixed(4)}%/h (${funding > 0 ? 'longs' : 'shorts'} crowded)`,
        );
      why.push(`$${Math.round((m.dayVolumeUsd ?? 0) / 1e6)}M traded today`);
      return {
        market: m.name,
        weight:
          Math.abs(change) / SPOT_MOVE_PERCENT +
          Math.abs(funding) / SPOT_FUNDING_PERCENT,
        notable: why.length > 1,
        why: why.join(', '),
      };
    })
    .filter((s) => s.notable)
    .sort((a, b) => b.weight - a.weight)
    .map((s) => ({ market: s.market, weight: s.weight, why: s.why }));
}

/** A move in 15 minutes, or in an hour, that's worth the team's look now, in %. */
export const MOVE_15M_PERCENT = 1.5;
export const MOVE_1H_PERCENT = 3;

/** "up 1.8% in 15 minutes (+3.2% in the hour)": a market's moves now, in words. */
export function moveWords(move: {
  change15m: number | null;
  change1h: number | null;
}): string {
  const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
  const { change15m: m15, change1h: h1 } = move;
  if (m15 !== null && Math.abs(m15) >= MOVE_15M_PERCENT)
    return `${m15 > 0 ? 'up' : 'down'} ${Math.abs(m15).toFixed(1)}% in 15 minutes${h1 !== null ? ` (${pct(h1)} in the hour)` : ''}`;
  if (h1 !== null)
    return `${h1 > 0 ? 'up' : 'down'} ${Math.abs(h1).toFixed(1)}% in the hour${m15 !== null ? ` (${pct(m15)} in 15 minutes)` : ''}`;
  return m15 !== null ? `${pct(m15)} in 15 minutes` : 'no recent move yet';
}

/** How strongly a market is moving now, against the thresholds: 1 or more is worth a look. */
export function moveStrength(move: {
  change15m: number | null;
  change1h: number | null;
}): number {
  return Math.max(
    Math.abs(move.change15m ?? 0) / MOVE_15M_PERCENT,
    Math.abs(move.change1h ?? 0) / MOVE_1H_PERCENT,
  );
}

/** The longest a role's description may be. */
export const MAX_BRIEF_LENGTH = 600;

/** The least and most a session may put up. */
export const MIN_BUDGET_USD = 10;
export const MAX_BUDGET_USD = 1_000_000;
/** The shortest and longest a session may run. */
export const MIN_SESSION_MINUTES = 15;
export const MAX_SESSION_HOURS = 72;

/** Hyperliquid's smallest order, by value. */
export const MIN_ORDER_USD = 10;
/** A paper fill pays Hyperliquid's base taker fee, and a little slippage. */
export const PAPER_FEE_RATE = 0.00045;
export const PAPER_SLIPPAGE = 0.0005;

/** One trade in the book, as the numbers need it. */
export interface BookTrade {
  market: string;
  side: 'long' | 'short';
  status: 'open' | 'closed';
  size: number;
  entryPrice: number;
  leverage: number;
  /** What it was opened with: its value at entry over its leverage. */
  marginUsd: number;
  /** Fees paid so far (entry, then exit). */
  feesUsd: number;
  /** Once closed: the result after fees (and funding, live). */
  pnlUsd?: number;
}

export interface Book {
  budgetUsd: number;
  /** The budget, plus closed results, less the fees of open trades. */
  cashUsd: number;
  /** Cash plus what open positions would make if closed at the price now. */
  equityUsd: number;
  realisedPnlUsd: number;
  unrealisedPnlUsd: number;
  /** Equity less the budget. */
  totalPnlUsd: number;
  feesUsd: number;
  marginUsedUsd: number;
  /** What a new trade's margin can use. */
  availableUsd: number;
  open: number;
  closed: number;
  wins: number;
  losses: number;
  /** Traded value, entries and exits. */
  volumeUsd: number;
}

const round = (n: number, places = 2) =>
  Math.round(n * 10 ** places) / 10 ** places;

/** The session's money, at the prices now (a market without one counts at its entry). */
export function bookOf(
  budgetUsd: number,
  trades: BookTrade[],
  mids: ReadonlyMap<string, number>,
): Book {
  let realised = 0;
  let unrealised = 0;
  let openFees = 0;
  let fees = 0;
  let margin = 0;
  let volume = 0;
  let wins = 0;
  let losses = 0;
  for (const t of trades) {
    fees += t.feesUsd;
    volume += t.size * t.entryPrice;
    if (t.status === 'closed') {
      const result = t.pnlUsd ?? 0;
      realised += result;
      if (result > 0) wins++;
      else losses++;
      // The exit's value, from the result: near enough for a volume figure.
      volume += Math.max(0, t.size * t.entryPrice + result);
      continue;
    }
    openFees += t.feesUsd;
    margin += t.marginUsd;
    const price = mids.get(t.market) ?? t.entryPrice;
    unrealised += pnl(t.side === 'long', t.size, t.entryPrice, price);
  }
  const cash = budgetUsd + realised - openFees;
  const equity = cash + unrealised;
  const open = trades.filter((t) => t.status === 'open').length;
  return {
    budgetUsd: round(budgetUsd),
    cashUsd: round(cash),
    equityUsd: round(equity),
    realisedPnlUsd: round(realised),
    unrealisedPnlUsd: round(unrealised),
    totalPnlUsd: round(equity - budgetUsd),
    feesUsd: round(fees),
    marginUsedUsd: round(margin),
    availableUsd: round(Math.max(0, equity - margin)),
    open,
    closed: trades.length - open,
    wins,
    losses,
    volumeUsd: round(volume),
  };
}

/** The stop the session's loss limit puts on a trade. */
export function ruleStop(
  rules: Pick<SessionRules, 'stopLossPercent'>,
  isLong: boolean,
  entry: number,
  leverage: number,
): number {
  const move = rules.stopLossPercent / 100 / leverage;
  return isLong ? entry * (1 - move) : entry * (1 + move);
}

/** The stop a trade gets: the one asked for if it's tighter, else the session's. */
export function stopFor(
  rules: Pick<SessionRules, 'stopLossPercent'>,
  isLong: boolean,
  entry: number,
  leverage: number,
  wanted?: number,
): number {
  const limit = ruleStop(rules, isLong, entry, leverage);
  if (wanted === undefined) return limit;
  return isLong ? Math.max(limit, wanted) : Math.min(limit, wanted);
}

/**
 * A trailing stop: once a trade is up as much as it risked (its gap, from
 * the entry to its first stop), its stop follows the
 * price at that gap, never back. Moves of under a tenth of the gap wait,
 * so a live stop isn't replaced every check. Null: the stop stays.
 */
export function trailedStop(
  isLong: boolean,
  entry: number,
  gap: number,
  stop: number,
  price: number,
): number | null {
  if (!(gap > 0)) return null;
  const next = isLong ? price - gap : price + gap;
  const inProfit = isLong ? next >= entry : next <= entry;
  const better = isLong ? next - stop : stop - next;
  return inProfit && better >= gap * TRAIL_STEP ? next : null;
}

/** The smallest trailing move worth making, as a share of the gap. */
export const TRAIL_STEP = 0.1;

/** A paper fill: the price now, a little worse for whoever crosses the spread. */
export function paperFill(mid: number, buying: boolean): number {
  return buying ? mid * (1 + PAPER_SLIPPAGE) : mid * (1 - PAPER_SLIPPAGE);
}

export const paperFee = (valueUsd: number) => valueUsd * PAPER_FEE_RATE;

/** A trade the agents ask for, in numbers. */
export interface OpenAsk {
  market: string;
  side: 'long' | 'short';
  /** Margin to put up, in USD (its value is this times the leverage). */
  marginUsd: number;
  leverage: number;
  /** The price it would open at. */
  price: number;
  stopLoss?: number;
  takeProfit?: number;
}

/** Everything that keeps a trade out of the session, in words for the agent. */
export function openProblems(
  rules: SessionRules,
  book: Book,
  openTrades: Pick<BookTrade, 'market'>[],
  ask: OpenAsk,
): string[] {
  const problems: string[] = [];
  const isLong = ask.side === 'long';
  const allowed = rules.markets.map((m) => m.toLowerCase());
  if (!allowed.length)
    problems.push(
      'This session has no markets yet: the scout picks them first.',
    );
  else if (!allowed.includes(ask.market.toLowerCase()))
    problems.push(
      `${ask.market} isn't one of this session's markets (${rules.markets.join(', ')}).`,
    );
  if (!Number.isInteger(ask.leverage) || ask.leverage < 1)
    problems.push('Leverage is a whole number, 1 or more.');
  else if (ask.leverage > rules.maxLeverage)
    problems.push(
      `This session trades at ${rules.maxLeverage}x leverage at most.`,
    );
  if (!(ask.marginUsd > 0)) problems.push('Give the margin to put up, in USD.');
  else {
    if (ask.marginUsd * ask.leverage < MIN_ORDER_USD)
      problems.push(
        `Too small: Hyperliquid's smallest order is $${MIN_ORDER_USD} of value (margin times leverage).`,
      );
    const cap = (book.budgetUsd * rules.maxTradePercent) / 100;
    if (ask.marginUsd > cap + 0.005)
      problems.push(
        `One trade may use at most ${rules.maxTradePercent}% of the budget: $${round(cap)} of margin.`,
      );
    if (ask.marginUsd > book.availableUsd + 0.005)
      problems.push(
        `Only $${book.availableUsd} is free for new trades right now.`,
      );
  }
  if (openTrades.length >= rules.maxOpenPositions)
    problems.push(
      `${rules.maxOpenPositions} position${rules.maxOpenPositions === 1 ? ' is' : 's are'} open already, the session's most: close one first.`,
    );
  if (
    openTrades.some((t) => t.market.toLowerCase() === ask.market.toLowerCase())
  )
    problems.push(
      `This session already has a position in ${ask.market}: close it before opening another.`,
    );
  if (ask.stopLoss !== undefined) {
    if (!(ask.stopLoss > 0)) problems.push('The stop loss must be a price.');
    else if (isLong ? ask.stopLoss >= ask.price : ask.stopLoss <= ask.price)
      problems.push(
        `A ${ask.side}'s stop loss goes ${isLong ? 'below' : 'above'} the price (${ask.price}).`,
      );
  }
  if (ask.takeProfit !== undefined) {
    if (!(ask.takeProfit > 0))
      problems.push('The take profit must be a price.');
    else if (isLong ? ask.takeProfit <= ask.price : ask.takeProfit >= ask.price)
      problems.push(
        `A ${ask.side}'s take profit goes ${isLong ? 'above' : 'below'} the price (${ask.price}).`,
      );
  }
  return problems;
}

/** Has the session lost as much as it may? */
export const drawdownHit = (
  rules: Pick<SessionRules, 'maxDrawdownPercent'>,
  book: Pick<Book, 'budgetUsd' | 'equityUsd'>,
) => book.equityUsd <= book.budgetUsd * (1 - rules.maxDrawdownPercent / 100);

/** Everything wrong with a set of limits, in words (none: fine). */
export function rulesProblems(rules: SessionRules): string[] {
  const problems: string[] = [];
  for (const [key, [min, max]] of Object.entries(RULE_LIMITS)) {
    const value = rules[key as keyof typeof RULE_LIMITS];
    if (!Number.isFinite(value) || value < min || value > max)
      problems.push(`${key} must be from ${min} to ${max}.`);
  }
  if (!Number.isInteger(rules.maxLeverage))
    problems.push('maxLeverage must be a whole number.');
  if (!Number.isInteger(rules.maxOpenPositions))
    problems.push('maxOpenPositions must be a whole number.');
  if (rules.markets.length > MAX_SESSION_MARKETS)
    problems.push(`Pick at most ${MAX_SESSION_MARKETS} markets.`);
  if (
    rules.riskLevel !== undefined &&
    (!Number.isInteger(rules.riskLevel) ||
      rules.riskLevel < 0 ||
      rules.riskLevel > 100)
  )
    problems.push('riskLevel must be a whole number from 0 to 100.');
  return problems;
}

/** The session's limits, as the agents read them. */
export function rulesInWords(rules: SessionRules, budgetUsd: number): string {
  const perTrade = round((budgetUsd * rules.maxTradePercent) / 100);
  return [
    rules.markets.length
      ? `Markets: ${rules.markets.join(', ')}.`
      : 'Markets: none picked yet (the scout adds them).',
    `Leverage: ${rules.maxLeverage}x at most.`,
    `Every trade has a stop: it loses at most ${rules.stopLossPercent}% of its margin (a tighter stop is fine).`,
    'Stops trail: once a trade is up as much as its stop risks, the stop follows the price at that distance and never moves back, so winners run until the price turns. No fixed take-profit targets.',
    `At most ${rules.maxOpenPositions} position${rules.maxOpenPositions === 1 ? '' : 's'} open, one per market.`,
    `At most $${perTrade} of margin per trade (${rules.maxTradePercent}% of the budget).`,
    `If the session is down ${rules.maxDrawdownPercent}% it stops and closes everything.`,
    ...(rules.riskLevel !== undefined
      ? [riskInWords(rules.riskLevel, budgetUsd)]
      : []),
  ].join(' ');
}

/** The risk level and what it enforces, as the agents read it. */
function riskInWords(level: number, budgetUsd: number): string {
  const guard = riskGuards(level);
  return [
    `Risk level: ${level}% (${riskWords(level)}).`,
    `A trade may lose at most $${round((budgetUsd * guard.maxLossPercent) / 100)} at its stop (${guard.maxLossPercent}% of the budget): size it and set its stop to fit.`,
    guard.maxAtrPercent !== null
      ? `No markets whose hourly candles move more than ${guard.maxAtrPercent}% on average.`
      : '',
    guard.withTrendOnly
      ? 'Only trades with the hourly trend (or in a sideways market).'
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}
