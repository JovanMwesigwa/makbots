import type { SessionRole, SessionRules } from './session-book.js';

/**
 * A trading session's setup, ready to start in a group chat: its markets and
 * limits, a budget and length to start from, and what each role does. Ours
 * (these templates) or the user's own (saved from a session).
 */
export interface StrategySetup {
  name: string;
  summary: string;
  /** What kind it is, in a word or two: "Momentum", "Pairs"… */
  style: string;
  budgetUsd: number;
  minutes: number;
  rules: SessionRules;
  /** What each role does; a role left out keeps its own words. */
  briefs: Partial<Record<SessionRole, string>>;
}

export interface StrategyTemplate extends StrategySetup {
  key: string;
}

const HOUR = 60;

/** The scout's job when the strategy names its markets: rank them, add nothing. */
const keepTo = (what: string) =>
  `Keep to this strategy's markets: add none and drop none. Each round, ${what}, and tell the analyst which ones are worth a look.`;

/**
 * The strategies a user can start from. Rules the agents can read from
 * session_candles: the trend (the close against its 20- and 50-candle
 * averages), the change over its 100 candles, the high and low of its last 20,
 * and the ATR. Markets that trade enough on Hyperliquid to get in and out.
 *
 * Ordered by how soon they trade: the first ones work the short charts and
 * open, close and swap positions all session; the next rank their markets
 * and act every round; the later ones wait for a setup (a trend, a new
 * high, a breakout) and can sit in cash for hours.
 */
export const STRATEGY_TEMPLATES: StrategyTemplate[] = [
  {
    key: 'hourly-rotation',
    name: 'Hourly rotation',
    style: 'Fast momentum',
    summary:
      'Long the strongest coins of the last hours, short the weakest, and swaps them every round as the ranking changes. Busy all session.',
    budgetUsd: 50,
    minutes: 8 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'AAVE', 'ZEC'],
      maxLeverage: 3,
      stopLossPercent: 15,
      maxOpenPositions: 4,
      maxTradePercent: 25,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo(
        'rank them by their change on the 1h chart, strongest to weakest',
      ),
      analyst:
        'Every round, rank the markets by their 1h change. Bring the trader the two strongest that sit above their 1h 20-candle average (long) and the two weakest below it (short). Say which open legs fell out of the top or bottom two.',
      risk: 'Approve longs above the 1h 20-candle average and shorts below it, equal margin each. Keep stops within 4% of entry. Close a leg once it crosses back through that average.',
      trader:
        "Hold up to two longs and two shorts from the analyst's ranking. Every round, close legs that left the top or bottom two and open the new ones. Take profit at twice the risk; don't wait for a perfect entry.",
    },
  },
  {
    key: 'range-scalper',
    name: 'Range scalper',
    style: 'Scalping',
    summary:
      'Buys the bottom of short ranges and sells the top on the 15-minute chart, in and out within the hour. Many small trades.',
    budgetUsd: 50,
    minutes: 6 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL', 'XRP', 'HYPE'],
      maxLeverage: 3,
      stopLossPercent: 10,
      maxOpenPositions: 3,
      maxTradePercent: 33,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo(
        'say which ones move sideways on the 15m chart, with a clear high and low over the last 20 candles',
      ),
      analyst:
        "On the 15m chart, find markets moving sideways. Near the 20-candle low, bring a long; near the high, a short. Stop just past the range, target the other side. Use session_scan's Range bottom and Range top setups. Set watches at the edges.",
      risk: 'Approve range trades only while the 1h trend is flat or agrees. Stop just outside the range, at most 3% from entry. Reject a trade in the middle of the range.',
      trader:
        "Take the range trades the analyst brings. Close at the other side of the range, at the stop, or after an hour if it hasn't moved your way, and take the next one. Small and quick.",
    },
  },
  {
    key: 'movers-desk',
    name: 'Movers desk',
    style: 'Momentum',
    summary:
      "Chases whatever is moving on Hyperliquid right now: the scout swaps in today's movers, the crew trades their pullbacks and moves on within hours.",
    budgetUsd: 50,
    minutes: 8 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE'],
      maxLeverage: 3,
      stopLossPercent: 12,
      maxOpenPositions: 3,
      maxTradePercent: 30,
      maxDrawdownPercent: 25,
    },
    briefs: {
      scout:
        "Every round, run session_scout and add the biggest liquid movers we don't have (session_add_market); drop markets gone quiet. Keep about six, and tell the analyst what you added and why.",
      analyst:
        "Trade with each mover's direction on the 15m and 1h charts: long pullbacks to the 15m 20-candle average in a rising market, short rallies to it in a falling one. Bring the best one or two each round.",
      risk: 'Approve only trades with the 1h direction of the move. Stop within 4% of entry. Reject a market trading less than its peers, or a third position on the same side.',
      trader:
        "Take the analyst's pullback trades. Take half at 1.5 times the risk and move the stop to break-even. Close anything that's been flat for two hours and move to the next mover.",
    },
  },
  {
    key: 'heart-burn',
    name: 'Heart Burn',
    style: 'High risk',
    summary:
      'High risk, high reward: 10x on the wildest coins, chasing breakouts on the 5- and 15-minute charts and adding to winners. Can double the budget, or lose half of it fast.',
    budgetUsd: 25,
    minutes: 12 * HOUR,
    rules: {
      markets: ['SOL', 'HYPE', 'DOGE', 'ZEC', 'WLD', 'AAVE'],
      maxLeverage: 10,
      stopLossPercent: 50,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 50,
    },
    briefs: {
      scout:
        "Every round, run session_scout and add the hottest liquid movers we don't have (session_add_market): big 24h moves, crowded funding. Drop anything gone quiet. Tell the analyst which ones are running.",
      analyst:
        'Hunt breakouts and breakdowns on the 5m and 15m charts in the fastest markets: a close past the 20-candle high or low, in the direction of the 1h move. Bring the trader the strongest one or two, with a tight stop and a target of three times the risk.',
      risk: 'This crew plays for big wins: approve fast breakouts at full size and 10x. Only reject a trade with no stop, against the 1h move, or in a market too thin to get out of. Every stop within 5% of entry.',
      trader:
        'Go in at full size the moment the analyst brings a breakout. When a trade is up twice its risk, move the stop to break-even and let it run, adding to it once if it keeps going. Cut losers at the stop without hesitation and take the next one.',
    },
  },
  {
    key: 'alts-vs-eth',
    name: 'Alts vs ETH',
    style: 'Pairs',
    summary:
      'When Solana and Hyperliquid outrun Ethereum, goes long the leader and short ETH at the same size. Closes both when the lead fades.',
    budgetUsd: 50,
    minutes: 72 * HOUR,
    rules: {
      markets: ['ETH', 'SOL', 'HYPE', 'NEAR'],
      maxLeverage: 2,
      stopLossPercent: 40,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 25,
    },
    briefs: {
      scout: keepTo(
        "compare SOL's, HYPE's and NEAR's change on the 4h chart with ETH's, and say which leads ETH by most",
      ),
      analyst:
        "A pair trade. Compare each alt's 4h change with ETH's. When one leads ETH by more than 5 points, bring the trader: long that alt and short ETH, the same margin each. Say when the lead has faded back to zero.",
      risk: 'Only approve both legs together, at the same margin: never one without the other. When either leg is closed, close the other.',
      trader:
        "Open the pair the analyst brings: long the leading alt and short ETH, equal margin, one right after the other. Close both together once the alt's lead over ETH fades to zero, or either stop is hit.",
    },
  },
  {
    key: 'long-short-momentum',
    name: 'Long-short momentum',
    style: 'Long-short',
    summary:
      'Long the two strongest coins, short the two weakest: hedged, so it can make money when the market goes either way.',
    budgetUsd: 100,
    minutes: 48 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'NEAR', 'ZEC'],
      maxLeverage: 2,
      stopLossPercent: 20,
      maxOpenPositions: 4,
      maxTradePercent: 25,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo(
        'rank them by their change on the 4h chart, strongest to weakest',
      ),
      analyst:
        'Rank the markets by their change on the 4h chart. Bring the trader the two strongest to go long and the two weakest to go short, at equal size. Re-rank every 12 hours and say what changed.',
      risk: 'Keep the book balanced: as much long as short, two of each, the same margin each. Reject a trade that leaves it one-sided for long. Each leg keeps its own stop.',
      trader:
        'Open the two longs and two shorts the analyst ranks, equal margin each. At each re-rank, swap out any leg that left the top or bottom two. Never keep more on one side than the other.',
    },
  },
  {
    key: 'trend-gap',
    name: 'Trend gap',
    style: 'Trend-following',
    summary:
      'Buys the leaders furthest above their trend and shorts the laggards furthest below it, across sector leaders.',
    budgetUsd: 100,
    minutes: 72 * HOUR,
    rules: {
      markets: ['BTC', 'SOL', 'HYPE', 'DOGE', 'AAVE', 'WLD', 'ZEC'],
      maxLeverage: 2,
      stopLossPercent: 24,
      maxOpenPositions: 4,
      maxTradePercent: 25,
      maxDrawdownPercent: 25,
    },
    briefs: {
      scout: keepTo(
        'rank them by how far the 1d close is above or below its 50-day average, in percent',
      ),
      analyst:
        "On the 1d chart, measure how far each market's close is above or below its 50-day average. Bring the trader the two furthest above (long) and the two furthest below (short), only where the 4h trend agrees.",
      risk: 'Approve longs only above the 50-day average and shorts only below it. Close a leg once it crosses back through that average. Keep longs and shorts even.',
      trader:
        "Hold up to two longs and two shorts from the analyst's ranking, equal margin. Re-check once a day: close a leg that crossed back through its 50-day average and take the next in line.",
    },
  },
  {
    key: 'cross-asset-starter',
    name: 'Cross-asset starter',
    style: 'Starter',
    summary:
      'A $10 desk across crypto, silver and Nvidia: two small positions at a time, never the same bet twice.',
    budgetUsd: 10,
    minutes: 24 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'DOGE', 'NEAR', 'xyz:SILVER', 'xyz:NVDA'],
      maxLeverage: 3,
      stopLossPercent: 15,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 30,
    },
    briefs: {
      scout: keepTo(
        'say which ones are trending and which are quiet, and whether US markets are open for xyz:NVDA',
      ),
      analyst:
        'BTC and ETH: trade with the 4h trend, entering on pullbacks. DOGE and NEAR: longs only while BTC trends up. xyz:SILVER: moves with metals, not crypto. xyz:NVDA: only during US market hours. Target twice the risk.',
      risk: 'Never two positions that are the same bet (DOGE and NEAR long, or BTC and ETH long): pair a crypto trade with silver or Nvidia. Each trade must be worth $10 or more (margin times leverage).',
      trader:
        'At most two positions, $5 margin at 3x each. Move the stop to break-even once a trade is up 5%. Avoid holding xyz:NVDA through earnings.',
    },
  },
  {
    key: 'boomer',
    name: 'Boomer',
    style: 'Steady',
    summary:
      'Simple, calculated moves: buys Bitcoin and Ethereum on pullbacks in an uptrend, at 2x, with the stop and target set before going in. Slow and steady.',
    budgetUsd: 50,
    minutes: 24 * HOUR,
    rules: {
      markets: ['BTC', 'ETH'],
      maxLeverage: 2,
      stopLossPercent: 10,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 10,
    },
    briefs: {
      scout: keepTo("say whether each one's 4h trend is up, flat or down"),
      analyst:
        'Long only. When the 4h trend is up and the price pulls back to its 4h 20-candle average, bring the trader a long: stop under the last swing low, target twice the risk. Show the numbers. Nothing when the 4h trend is down.',
      risk: 'Approve only longs with the 4h trend, a stop set before entry and a target of at least twice the risk. No more than half the budget in one trade. Reject anything rushed.',
      trader:
        "Buy the pullbacks the analyst brings at the planned stop and target, and leave them alone: don't move the stop except to break-even once a trade is up its risk. When the 4h trend turns down, close and wait.",
    },
  },
  {
    key: 'momentum-rotation',
    name: 'Momentum rotation',
    style: 'Momentum',
    summary:
      'Rides the two strongest majors, and only while Bitcoin is in an uptrend. Re-ranks twice a day.',
    budgetUsd: 50,
    minutes: 72 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'NEAR', 'ZEC'],
      maxLeverage: 2,
      stopLossPercent: 20,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 25,
    },
    briefs: {
      scout: keepTo(
        "rank them by their change on the 4h chart (about the last 17 days), strongest first, and say whether BTC's 1d trend is up",
      ),
      analyst:
        "Momentum, long only. Rank the markets by their 4h change, strongest first. Bring the trader the top two, but only while BTC's 1d trend is up: when it isn't, say so and bring nothing. Re-rank about every 12 hours.",
      risk: 'Approve only longs in the two strongest markets, and only while BTC trends up on the 1d chart. Close everything once BTC loses its uptrend. No shorts.',
      trader:
        'Hold the two strongest markets, long, split evenly. When one falls out of the top two at a re-rank, close it and buy the new one. When BTC turns down, go to cash and wait.',
    },
  },
  {
    key: 'three-timeframe',
    name: 'Three-timeframe agreement',
    style: 'Trend-following',
    summary:
      'Only trades when the hourly, 4-hour and daily trends all point the same way. Gets out when the hourly breaks.',
    budgetUsd: 50,
    minutes: 48 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL'],
      maxLeverage: 3,
      stopLossPercent: 15,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo('check the 1h, 4h and 1d trend of each'),
      analyst:
        'Read each market on the 1h, 4h and 1d charts. Bring the trader a long when all three trends are up, a short when all three are down, nothing when they disagree. Say when the 1h trend breaks on an open one.',
      risk: 'Approve only trades where all three trends agree. Close a position once its 1h trend turns. Never more than one position per direction.',
      trader:
        'Trade only when the analyst says all three time frames agree. Get out as soon as the 1h trend breaks: take the small loss or the profit and wait for them to line up again.',
    },
  },
  {
    key: 'us-session-trend',
    name: 'US-session trend',
    style: 'Trend-following',
    summary:
      'Trades with the trend on the hourly chart, entering only while the US is trading (12:00 to 20:00 UTC).',
    budgetUsd: 50,
    minutes: 24 * HOUR,
    rules: {
      markets: ['ETH', 'SOL', 'HYPE', 'WLD'],
      maxLeverage: 3,
      stopLossPercent: 18,
      maxOpenPositions: 2,
      maxTradePercent: 40,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo(
        'say which markets trend the same way on the 1h and 4h charts',
      ),
      analyst:
        'Bring setups only between 12:00 and 20:00 UTC. Long when the 1h and 4h trends are both up and price pulls back to its 1h 20-candle average; short the mirror. Outside those hours, set watches instead.',
      risk: 'Reject entries outside 12:00 to 20:00 UTC. Keep stops within 6% of entry. Close a position once its 1h trend turns against it.',
      trader:
        'Take the trend setups the analyst brings during the US session. Exit when the 1h trend turns against the position, or at the stop. Positions may run past 20:00; new ones wait for the next day.',
    },
  },
  {
    key: 'breakout-hold',
    name: '20-day high hold',
    style: 'Breakout',
    summary:
      'Buys when a major closes at a new 20-day high and holds while new highs keep printing, then steps aside in cash.',
    budgetUsd: 50,
    minutes: 72 * HOUR,
    rules: {
      markets: ['BTC', 'ETH', 'SOL', 'HYPE'],
      maxLeverage: 2,
      stopLossPercent: 20,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo(
        'check which markets closed at or near the high of their last 20 days on the 1d chart',
      ),
      analyst:
        'Long only. On the 1d chart, bring the trader a market whose last close is at its 20-day high. While it holds, check whether new highs keep coming; say when a market has gone 5 days without one.',
      risk: 'Approve longs only at a fresh 20-day high. No shorts. Keep the stop at least 10% under entry, and close what has gone 5 days without a new high.',
      trader:
        'Buy the 20-day highs the analyst brings. Hold while new highs keep printing, and raise the stop under each new high. When one stalls 5 days without a new high, close it and wait in cash.',
    },
  },
  {
    key: 'squeeze-breakout',
    name: 'Squeeze breakout',
    style: 'Breakout',
    summary:
      'Waits for a quiet, tight range on the 4-hour chart, then trades the break out of it in the direction of the daily trend.',
    budgetUsd: 50,
    minutes: 72 * HOUR,
    rules: {
      markets: ['BTC', 'SOL', 'HYPE', 'ZEC'],
      maxLeverage: 3,
      stopLossPercent: 15,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 20,
    },
    briefs: {
      scout: keepTo(
        'say which markets are in a tight 4h range, with ATR low against their price',
      ),
      analyst:
        "On the 4h chart, find a market in a tight range (low ATR percent). Set a watch just past the range's high and low. When one breaks in the direction of the 1d trend, bring the trader: stop on the other side of the range, target twice the risk.",
      risk: 'Approve breakouts only in the direction of the 1d trend. Reject one that comes back inside the range before it opens. Target at least twice the risk.',
      trader:
        'Take breakouts the analyst brings with the stop at the other side of the range. Take half at twice the risk and move the stop to break-even; close if price falls back inside the range.',
    },
  },
];
