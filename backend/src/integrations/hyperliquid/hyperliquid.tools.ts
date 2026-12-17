import { PrismaService } from '../../prisma/prisma.service.js';
import { checkTrade, tradingScope } from '../../playbooks/trading-scope.js';
import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import { marketMatches, type PerpMarket } from './hyperliquid-markets.js';
import {
  Hyperliquid,
  VENUE,
  type OpenPositionInput,
} from './hyperliquid.service.js';
import { allowedMarket, AUTONOMY, MARGIN_MODES, SIDES } from './perps-rules.js';
import { PerpsRulesService } from './perps-rules.service.js';
import {
  DEFAULT_CANDLES,
  INTERVALS,
  MAX_CANDLES,
  summarize,
  type Interval,
} from './hyperliquid-candles.js';
import {
  moodOf,
  TOP_OPPORTUNITIES,
  universe,
  watchList,
} from './hyperliquid-opportunities.js';
import {
  byScore,
  DEFAULT_IDEA_MARKETS,
  findIdeas,
  IDEA_HOURS,
  MAX_IDEA_MARKETS,
} from './hyperliquid-ideas.js';
import { PerpsStrategies } from './perps-strategies.js';
import {
  MAX_WAIT_DAYS,
  TRAIL_MAX,
  TRAIL_MIN,
  TRIGGERS,
  type StrategyInput,
} from './perps-strategy.js';
import { PerpsWatcher } from './perps-watch.js';

const MARKET = {
  type: 'string',
  description:
    'The market as Hyperliquid names it: "BTC", "ETH", "SOL" on its main exchange; on builder exchanges (commodities, stocks, FX, pre-IPO companies…) with the exchange first, e.g. "xyz:GOLD", "xyz:TSLA", "xyz:ANT" (Anthropic). Not sure of the name? Search with hyperliquid_markets first',
  maxLength: 40,
} as const;

const OPEN = objectSchema<Omit<OpenPositionInput, 'marginMode'>>(
  {
    market: MARKET,
    side: {
      type: 'string',
      enum: ['long', 'short'],
      description:
        'long (gains when the price rises) or short (gains when it falls)',
    },
    sizeUsd: {
      type: 'string',
      description:
        'What the position is worth in USD (size × price, not the margin), e.g. "500". Give this or size.',
      maxLength: 20,
    },
    size: {
      type: 'string',
      description:
        'Its size in the market\'s units, e.g. "0.01" BTC. Give this or sizeUsd.',
      maxLength: 20,
    },
    leverage: {
      type: 'integer',
      description:
        "Leverage, a whole number: the margin is the position's value divided by it. Within the market's and the user's limits.",
    },
    limitPrice: {
      type: 'string',
      description:
        'For a limit entry: the price to open at (a long buys at or below it, a short sells at or above it). Leave out to open at market now.',
      maxLength: 20,
    },
    takeProfit: {
      type: 'string',
      description:
        'The price to take profit at (above the entry for a long, below for a short). Optional.',
      maxLength: 20,
    },
    stopLoss: {
      type: 'string',
      description:
        "The price to cut the loss at (below the entry for a long, above for a short). Required when the user's rules say so.",
      maxLength: 20,
    },
    maxSlippagePercent: {
      type: 'number',
      description:
        'For a market entry: how far past the price it may fill, in percent, above 0 and at most 5. 1 if not given.',
    },
  },
  ['market', 'side', 'leverage'],
);

type RulesInput = {
  markets?: string[];
  sides?: string;
  marginMode?: string;
  maxLeverage?: number;
  maxPositionUsd?: string;
  maxTotalUsd?: string;
  maxOpenPositions?: number;
  dailyLossUsd?: string;
  requireStopLoss?: boolean;
  maxLossPerTradeUsd?: string;
  strategy?: string;
  autonomy?: string;
};

const RULES = objectSchema<RulesInput>(
  {
    markets: {
      type: 'array',
      description:
        'The markets the agent may trade, e.g. ["BTC", "ETH", "xyz:GOLD"]',
      items: { type: 'string', maxLength: 40 },
      minItems: 1,
      maxItems: 50,
    },
    sides: {
      type: 'string',
      enum: SIDES,
      description: 'Which positions: "both", "long" only or "short" only',
    },
    marginMode: {
      type: 'string',
      enum: MARGIN_MODES,
      description:
        '"isolated" (each position risks only its own margin) or "cross" (the whole account backs every position)',
    },
    maxLeverage: { type: 'integer', description: 'The most leverage, e.g. 5' },
    maxPositionUsd: {
      type: 'string',
      description: 'The most one position may be worth (size × price), in USD',
      maxLength: 20,
    },
    maxTotalUsd: {
      type: 'string',
      description: 'The most all open positions together may be worth, in USD',
      maxLength: 20,
    },
    maxOpenPositions: {
      type: 'integer',
      description: 'The most positions open at once',
    },
    dailyLossUsd: {
      type: 'string',
      description:
        'No new positions once the day’s realised loss (UTC day) reaches this, in USD',
      maxLength: 20,
    },
    requireStopLoss: {
      type: 'boolean',
      description: 'Whether every position must have a stop loss',
    },
    maxLossPerTradeUsd: {
      type: 'string',
      description:
        'Optional: the most one position may lose at its stop loss, in USD (then every position needs a stop loss)',
      maxLength: 20,
    },
    strategy: {
      type: 'string',
      description:
        'Optional: how the user wants the agent to trade, in their words (when to enter, take profit, timeframes…). For the agent to follow; not enforced in code.',
      maxLength: 2000,
    },
    autonomy: {
      type: 'string',
      enum: AUTONOMY,
      description:
        '"autopilot" (the default: you open positions and start strategies within the rules on your own) or "ask" (each waits for the user\'s approval). Only if the user said which.',
    },
  },
  [],
);

const STRATEGY = objectSchema<StrategyInput>(
  {
    market: MARKET,
    side: {
      type: 'string',
      enum: ['long', 'short'],
      description: 'The position to open when it fires',
    },
    trigger: {
      type: 'string',
      enum: TRIGGERS,
      description:
        '"above": fire when the price rises to triggerPrice or higher (a breakout); "below": when it falls to it or lower (a dip). The price must not be there yet.',
    },
    triggerPrice: {
      type: 'string',
      description: 'The price level, e.g. "95000"',
      maxLength: 20,
    },
    sizeUsd: {
      type: 'string',
      description:
        'What the position is worth in USD when it opens (size × price, not the margin), e.g. "500"',
      maxLength: 20,
    },
    leverage: { type: 'integer', description: 'Leverage, a whole number' },
    takeProfit: {
      type: 'string',
      description: 'Optional: the take profit price',
      maxLength: 20,
    },
    stopLoss: {
      type: 'string',
      description:
        "The stop loss price. Required when the user's rules say so, unless trailPercent is given (it sets one).",
      maxLength: 20,
    },
    trailPercent: {
      type: 'number',
      description: `Optional trailing stop: the stop follows the best price by this percent (${TRAIL_MIN} to ${TRAIL_MAX}) and never moves back. With a stopLoss too, the tighter of the two to start.`,
    },
    paper: {
      type: 'boolean',
      description:
        'Paper trading: filled on paper at the mid price, nothing placed, results before fees. When the user asks to practise or test a strategy.',
    },
    expiresInHours: {
      type: 'number',
      description: `How long it waits for its trigger, in hours. ${MAX_WAIT_DAYS} days if not given.`,
    },
  },
  ['market', 'side', 'trigger', 'triggerPrice', 'sizeUsd', 'leverage'],
);

/**
 * Hyperliquid's functions for agents: markets and the account; opening a
 * position (asks the user; opened by HyperliquidActions once approved);
 * closing, TP/SL and cancelling (at once: they reduce risk); deposits and
 * withdrawals (asked); and proposing the trading rules (asked).
 */
/** A market's numbers now, for the agent and the quotes card. */
const quoteOf = (m: PerpMarket) => ({
  market: m.name,
  price: m.midPx ?? m.markPx,
  change24hPercent: m.prevDayPx
    ? round(((m.markPx - m.prevDayPx) / m.prevDayPx) * 100, 2)
    : null,
  fundingHourlyPercent: round((m.funding ?? 0) * 100, 5),
  openInterestUsd: Math.round((m.openInterest ?? 0) * m.markPx),
  volume24hUsd: Math.round(m.dayVolumeUsd ?? 0),
  maxLeverage: m.maxLeverage,
  ...(m.isolatedOnly && { isolatedOnly: true }),
  ...(m.category && { category: m.category }),
  ...(m.keywords && { knownAs: m.keywords }),
});

/** How many markets' candles a scan reads at once. */
const SCAN_AT_ONCE = 4;

const round = (n: number, decimals: number) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;

@Injectable()
@Can.Anyone()
export class HyperliquidTools {
  constructor(
    private readonly hyperliquid: Hyperliquid,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly rules: PerpsRulesService,
    private readonly watcher: PerpsWatcher,
    private readonly strategies: PerpsStrategies,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * In a trading playbook's chat, a trade is held to the playbook in code:
   * none when it only informs, paper only when it practises, never above
   * its size (trading-scope.ts).
   */
  private async playbookCheck(
    paper: boolean,
    input: { market: string; sizeUsd?: string; size?: string },
  ) {
    const scope = await tradingScope(
      this.prisma,
      currentReply().conversationId,
    );
    if (!scope) return;
    let usd = Number(input.sizeUsd);
    if (!Number.isFinite(usd) && input.size) {
      const m = await this.hyperliquid.market(input.market);
      usd = Number(input.size) * (m.midPx ?? m.markPx);
    }
    checkTrade(scope, { paper, usd: Number.isFinite(usd) ? usd : 0 });
  }

  /** Whether the agent acts on its own (autopilot, the default) or asks each time. */
  private async autopilot(userId: string, agentId: string) {
    const rules = await this.rules.get(userId, agentId, VENUE);
    return rules?.autonomy !== 'ask';
  }

  /**
   * Scans markets' candles for trade ideas (hyperliquid-ideas.ts), a few at
   * a time: each market's trend and price, and its ideas within the rules'
   * sides, sized for the user, those outside the rules' markets marked
   * (paper only).
   */
  private async scan(
    reply: { userId: string; agentId: string },
    names: string[],
    interval: Interval,
    input: { sizeUsd?: string; leverage?: number },
  ) {
    const rules = await this.rules.get(reply.userId, reply.agentId, VENUE);
    const sizeUsd =
      input.sizeUsd ??
      String(Math.min(100, Number(rules?.maxPositionUsd ?? 100)));
    const one = async (name: string) => {
      try {
        const [found, market] = await Promise.all([
          this.hyperliquid.candles(name, interval, 100),
          this.hyperliquid.market(name),
        ]);
        const leverage = Math.max(
          1,
          Math.min(
            input.leverage ?? 2,
            market.maxLeverage,
            rules?.maxLeverage ?? Infinity,
          ),
        );
        const allowed = !rules || !!allowedMarket(rules, found.market);
        return {
          market: found.market,
          trend: summarize(found.candles)?.trend ?? null,
          price: found.candles.at(-1)?.c ?? null,
          ideas: findIdeas(found.market, found.candles)
            // Only the sides the rules allow.
            .filter(
              (idea) =>
                !rules || rules.sides === 'both' || rules.sides === idea.side,
            )
            .map((idea) => ({
              ...idea,
              sizeUsd,
              leverage,
              expiresInHours: IDEA_HOURS[interval],
              // Live is checked against the rules' markets: outside them, paper only.
              ...(!allowed && { allowed: false }),
              // The last candles, for the card's small chart.
              candles: found.candles.slice(-48),
            })),
        };
      } catch (error) {
        return {
          market: name,
          trend: null,
          price: null,
          ideas: [],
          error:
            error instanceof ToolInputError
              ? error.message
              : "Couldn't read its candles.",
        };
      }
    };
    // A few at a time: Hyperliquid limits how fast candles are read.
    const scans: Awaited<ReturnType<typeof one>>[] = [];
    for (let i = 0; i < names.length; i += SCAN_AT_ONCE)
      scans.push(
        ...(await Promise.all(names.slice(i, i + SCAN_AT_ONCE).map(one))),
      );
    return scans;
  }

  @AgentFunction({
    name: 'hyperliquid_markets',
    description:
      'Hyperliquid perps markets with prices now, shown to the user as a card: each one\'s price, 24h change, hourly funding, open interest, 24h volume, most leverage and whether it\'s isolated-only. Name the markets asked about (e.g. ["BTC","ETH","xyz:GOLD"], from any exchange), or list an exchange: the main one (crypto) by default, or a builder exchange by its dex (e.g. "xyz": commodities like GOLD and SILVER, stocks, FX, indices), filtered by search and sorted by volume, funding or the day\'s move.',
    inputSchema: objectSchema<{
      markets?: string[];
      dex?: string;
      search?: string;
      sortBy?: 'volume' | 'funding' | 'change';
      limit?: number;
    }>(
      {
        markets: {
          type: 'array',
          items: MARKET,
          maxItems: 20,
          description:
            'Just these markets, in this order, e.g. ["BTC","ETH","SOL"] or ["xyz:GOLD","xyz:TSLA"]. Leave out to list an exchange.',
        },
        dex: {
          type: 'string',
          description:
            'An exchange to list: a builder one, e.g. "xyz" (commodities, stocks, FX, pre-IPO companies like Anthropic), or "" for the main crypto one (the default). Leave out with search to search every exchange.',
          maxLength: 20,
        },
        search: {
          type: 'string',
          description:
            'Only markets whose ticker, or a word they\'re known by, contains this: "GOLD", "ANT", or a name like "anthropic", "openai", "spacex". Without dex, searches every exchange.',
          maxLength: 40,
        },
        sortBy: {
          type: 'string',
          enum: ['volume', 'funding', 'change'],
          description:
            'volume (default), funding (highest hourly funding first), or change (biggest 24h move first, up or down)',
        },
        limit: {
          type: 'integer',
          description:
            'How many to list, 1 to 40 (40 if left out). Ignored when markets are named.',
        },
      },
      [],
    ),
  })
  markets(
    input: {
      markets?: string[];
      dex?: string;
      search?: string;
      sortBy?: 'volume' | 'funding' | 'change';
      limit?: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_markets', ctx, async () => {
      const named = input.markets?.length
        ? await Promise.all(
            [...new Set(input.markets)].map((m) => this.hyperliquid.market(m)),
          )
        : null;
      // A search without an exchange looks on all of them.
      const [listed, exchanges] = await Promise.all([
        named
          ? null
          : input.dex === undefined && input.search
            ? this.hyperliquid.allMarkets()
            : this.hyperliquid.markets(input.dex ?? ''),
        this.hyperliquid.exchanges(),
      ]);
      const search = input.search;
      const change = (m: PerpMarket) =>
        m.prevDayPx ? (m.markPx - m.prevDayPx) / m.prevDayPx : 0;
      const order = {
        volume: (a: PerpMarket, b: PerpMarket) =>
          (b.dayVolumeUsd ?? 0) - (a.dayVolumeUsd ?? 0),
        funding: (a: PerpMarket, b: PerpMarket) =>
          (b.funding ?? 0) - (a.funding ?? 0),
        change: (a: PerpMarket, b: PerpMarket) =>
          Math.abs(change(b)) - Math.abs(change(a)),
      }[input.sortBy ?? 'volume'];
      const all = named ?? listed ?? [];
      const shown = named
        ? named
        : all
            .filter((m) => !search || marketMatches(m, search))
            .sort(order)
            .slice(0, Math.min(Math.max(Math.floor(input.limit ?? 40), 1), 40));
      return {
        shown:
          "The user sees these markets as a card in the chat (prices, 24h change, funding, volume). Don't list each figure again: say what stands out, in a line or two.",
        venue: VENUE,
        venueName: 'Hyperliquid',
        exchanges: exchanges.map((e) => ({
          dex: e.dex || 'main',
          name: e.name,
        })),
        quotes: shown.map(quoteOf),
        ...(!named &&
          all.length > shown.length && {
            note: `${all.length - shown.length} more: narrow it with search, raise the limit or name the markets.`,
          }),
      };
    });
  }

  @AgentFunction({
    name: 'hyperliquid_candles',
    description:
      "A Hyperliquid market's price history (candles), shown to the user as a chart, and what it says, worked out in code: the change over the period, its high and low, the recent high and low (the last 20 candles: levels to break out above or buy dips near), the trend (closes against their 20 and 50 candle averages), ATR (how far a candle normally moves, in price and %), and stops 1.5 ATR from the last close for a long or a short (outside the normal noise). Read it before proposing a strategy or a stop: base levels and stops on these numbers, never on a guess. 1h candles suit most trades; 15m for quick ones, 4h or 1d for swings.",
    inputSchema: objectSchema<{
      market: string;
      interval?: Interval;
      count?: number;
    }>(
      {
        market: MARKET,
        interval: {
          type: 'string',
          enum: INTERVALS,
          description: 'Candle length: 5m, 15m, 1h (default), 4h or 1d',
        },
        count: {
          type: 'integer',
          description: `How many candles, 20 to ${MAX_CANDLES}. ${DEFAULT_CANDLES} if not given.`,
        },
      },
      ['market'],
    ),
  })
  candles(
    input: { market: string; interval?: Interval; count?: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_candles', ctx, async () => {
      const found = await this.hyperliquid.candles(
        input.market,
        input.interval ?? '1h',
        input.count ?? DEFAULT_CANDLES,
      );
      return {
        shown:
          "The user sees these candles as a chart in the chat. Don't list prices from it: say what matters (the trend, the levels, how much it moves) in a line or two.",
        venue: VENUE,
        venueName: 'Hyperliquid',
        ...found,
        summary: summarize(found.candles),
      };
    });
  }

  @AgentFunction({
    name: 'hyperliquid_find_ideas',
    description:
      'Scans Hyperliquid markets\' candles for trade ideas, found in code, and shows them to the user as idea cards: a dip to buy or a breakout in an uptrend, a rally to short or a breakdown in a downtrend, the edges of a sideways range. Each idea has its trigger level, a stop 1.5 ATR away, a take profit (about 2x the risk), how far it is from the price, why, in words, and a setup score from 0 to 100 (the trend\'s strength, reward against risk, nearness to the price), best first. The user starts any of them on paper or live with one tap on its card (live ones checked against this agent\'s trading rules then), or dismisses it. Scans the markets the user\'s rules allow, or BTC, ETH, SOL and gold, unless markets are given. Use it for "any ideas?", "what looks good?", "find me a trade". Ideas are setups, not predictions: never promise they\'ll work.',
    inputSchema: objectSchema<{
      markets?: string[];
      interval?: Interval;
      sizeUsd?: string;
      leverage?: number;
    }>(
      {
        markets: {
          type: 'array',
          items: MARKET,
          maxItems: MAX_IDEA_MARKETS,
          description: `Just these markets, up to ${MAX_IDEA_MARKETS}. Leave out for the markets the user's rules allow (or BTC, ETH, SOL and gold).`,
        },
        interval: {
          type: 'string',
          enum: INTERVALS,
          description:
            'Candle length: 4h (default) for swing ideas that wait days; 1h for ideas within a day or two; 1d for longer ones',
        },
        sizeUsd: {
          type: 'string',
          description:
            'What each idea\'s position would be worth in USD, e.g. "100". Leave out for $100, or less if the rules\' biggest position is smaller.',
          maxLength: 20,
        },
        leverage: {
          type: 'integer',
          description:
            "Each idea's leverage. Leave out for 2x (or less, within the rules and the market).",
        },
      },
      [],
    ),
  })
  findIdeas(
    input: {
      markets?: string[];
      interval?: Interval;
      sizeUsd?: string;
      leverage?: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_find_ideas', ctx, async () => {
      const reply = currentReply();
      const rules = await this.rules.get(reply.userId, reply.agentId, VENUE);
      const interval = input.interval ?? '4h';
      const names = (
        input.markets?.length
          ? input.markets
          : rules?.markets.length
            ? rules.markets
            : DEFAULT_IDEA_MARKETS
      ).slice(0, MAX_IDEA_MARKETS);
      const scans = await this.scan(reply, names, interval, input);
      const ideas = scans
        .flatMap((s) => s.ideas)
        .sort(byScore)
        .slice(0, 6);
      return {
        shown: ideas.length
          ? "The user sees each idea as a card, best scored first: its levels, why, its setup score (0 to 100, from the trend's strength, reward against risk, and how near the price its level is: a rating of the setup, not its chance of winning), the dollars it risks and could make, and buttons to start it on paper or live, or dismiss it. Don't repeat the levels: in a line or two, point to the best scored one and what makes it so, and that paper is a good way to try one. Never promise any will work."
          : 'No setups near the price in these markets now. Say so in a line, with the trend of each, and offer to scan other markets or another interval.',
        venue: VENUE,
        venueName: 'Hyperliquid',
        interval,
        ideas,
        scanned: scans.map(({ ideas: found, ...scan }) => ({
          ...scan,
          ideas: found.length,
        })),
      };
    });
  }

  @AgentFunction({
    name: 'hyperliquid_opportunities',
    description:
      'A morning brief of the best opportunities across Hyperliquid, found in code, shown to the user as a card: the market\'s mood (how many of the busiest markets trend up, down or sideways, and BTC\'s day), the top setups across the busiest markets (crypto, commodities, stocks) and the user\'s own, best scored first, each a trade idea the user can start on paper or live from the card, and markets worth watching (a big move in 24 hours, or crowded funding). Use it for /opportunities, "what\'s the best opportunity?", "morning brief", "what should I look at today?". Wider than hyperliquid_find_ideas (a few markets); with markets named ("/opportunities perps BTC ETH"), the same brief for just those, every setup on them. Opportunities are setups, not predictions: never promise they\'ll work.',
    inputSchema: objectSchema<{
      markets?: string[];
      interval?: Interval;
      sizeUsd?: string;
      leverage?: number;
    }>(
      {
        markets: {
          type: 'array',
          items: MARKET,
          maxItems: 10,
          description:
            'Only these markets, e.g. ["BTC"] or ["ETH","xyz:GOLD"], when the user names some. Leave out for the whole market.',
        },
        interval: {
          type: 'string',
          enum: INTERVALS,
          description:
            'Candle length: 4h (default) for setups that play out over days; 1h for within a day or two; 1d for longer ones',
        },
        sizeUsd: {
          type: 'string',
          description:
            'What each position would be worth in USD, e.g. "100". Leave out for $100, or less if the rules\' biggest position is smaller.',
          maxLength: 20,
        },
        leverage: {
          type: 'integer',
          description:
            "Each one's leverage. Leave out for 2x (or less, within the rules and the market).",
        },
      },
      [],
    ),
  })
  opportunities(
    input: {
      markets?: string[];
      interval?: Interval;
      sizeUsd?: string;
      leverage?: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_opportunities', ctx, async () => {
      const reply = currentReply();
      const interval = input.interval ?? '4h';
      const [markets, rules] = await Promise.all([
        this.hyperliquid.allMarkets(),
        this.rules.get(reply.userId, reply.agentId, VENUE),
      ]);
      // Named markets, as Hyperliquid names them (any exchange): the brief on just those.
      const focus = input.markets?.length
        ? (
            await Promise.all(
              [...new Set(input.markets)].map((m) =>
                this.hyperliquid.market(m),
              ),
            )
          ).map((m) => m.name)
        : null;
      const names = focus ?? universe(markets, rules?.markets ?? []);
      const scans = await this.scan(reply, names, interval, input);
      // Across the market: the best idea of each, then the best of those.
      // On named markets: every idea on them, best first.
      const ideas = (
        focus
          ? scans.flatMap((s) => s.ideas)
          : scans
              .map((s) => [...s.ideas].sort(byScore)[0])
              .filter((idea) => idea !== undefined)
      )
        .sort(byScore)
        .slice(0, TOP_OPPORTUNITIES);
      const trends = new Map(scans.map((s) => [s.market, s.trend]));
      const btc = markets.find((m) => m.name === 'BTC');
      return {
        shown: ideas.length
          ? "The user sees a morning brief card: the market's mood, the top opportunities as trade ideas (levels, why, setup score, the dollars at risk and to be made, buttons to start each on paper or live), and markets worth watching. Don't repeat what's on it: in two or three sentences, say what the market is doing, which opportunity stands out and why, and one market to keep an eye on. Suggest paper for a first try. Never promise any will work."
          : "The user sees a brief card with the market's mood and markets worth watching, and no setups near the price now. Say so in a line or two, with what the market is doing, and offer another interval.",
        venue: VENUE,
        venueName: 'Hyperliquid',
        interval,
        ...(focus && { focus }),
        at: new Date().toISOString(),
        mood: {
          ...moodOf(scans.map((s) => s.trend)),
          ...(btc && {
            btc: {
              price: btc.markPx,
              change24hPercent: btc.prevDayPx
                ? round(((btc.markPx - btc.prevDayPx) / btc.prevDayPx) * 100, 2)
                : null,
              trend: trends.get('BTC') ?? null,
            },
          }),
        },
        ideas,
        watch: watchList(
          focus ? markets.filter((m) => focus.includes(m.name)) : markets,
          trends,
        ),
        scanned: scans.map(({ ideas: found, ...scan }) => ({
          ...scan,
          ideas: found.length,
        })),
      };
    });
  }

  @AgentFunction({
    name: 'hyperliquid_order_book',
    description:
      "A Hyperliquid market's order book now, shown to the user as a card: the best 10 bids and asks (price, size, number of orders).",
    inputSchema: objectSchema<{ market: string }>({ market: MARKET }, [
      'market',
    ]),
  })
  book(input: { market: string }, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_order_book', ctx, async () => ({
      shown:
        "The user sees the order book as a card in the chat. Don't list the levels again: say what matters (the spread, where the size sits).",
      venue: VENUE,
      venueName: 'Hyperliquid',
      ...(await this.hyperliquid.book(input.market)),
    }));
  }

  @AgentFunction({
    name: 'hyperliquid_account',
    description:
      "The user's Hyperliquid account now and this agent's trading rules: account value, USDC free to trade, margin used, today's realised profit or loss, each open position (side, size, entry, price, value, unrealised P&L, leverage, liquidation price, take profit, stop loss, funding) and each waiting order (with its orderId). Call it before trading. If the rules aren't set, propose them at once with hyperliquid_set_rules (the user fills in the rest on its card): don't ask for them in text.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  account(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_account', ctx, () => {
      const reply = currentReply();
      return this.hyperliquid.overview(reply.userId, reply.agentId);
    });
  }

  @AgentFunction({
    name: 'hyperliquid_open_position',
    description:
      'Opens (or adds to) a long or short on Hyperliquid: at market now, or a limit entry (limitPrice); with leverage, and optional take profit and stop loss. It must fit the trading rules the user set for this agent (markets, sides, leverage, sizes, open positions, daily loss, stop loss); a refusal says which rule, so change the ask or tell the user, never work around it. On autopilot (the rules\' autonomy, the default) it opens at once and answers with the fill; when the user chose "ask", they see a card to approve (size, value, margin, liquidation price, TP/SL, their rules) and it answers "pending", then opens once approved, checked again at the price then. Only what the user asked for, or what their strategy calls for. makbots watches it and posts here when it closes or nears liquidation. For an entry at a price later (a breakout, a dip) use hyperliquid_create_strategy.',
    inputSchema: OPEN,
  })
  open(input: OpenPositionInput, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_open_position', ctx, async () => {
      const reply = currentReply();
      await this.playbookCheck(false, input);
      const review = await this.hyperliquid.reviewOpen(
        reply.userId,
        reply.agentId,
        input,
      );
      if (await this.autopilot(reply.userId, reply.agentId))
        return {
          autopilot:
            'Opened on autopilot, within the rules: tell the user what filled.',
          ...(await this.watcher.open(reply, review.input)),
        };
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'hyperliquid_open_position',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'hyperliquid_create_strategy',
    description:
      'Sets up a rule-based strategy on Hyperliquid that runs while the user is away: when the market\'s price rises above (or falls below) a level, makbots opens the position in code within the rules (checked again then), with its take profit and stop loss on Hyperliquid, and an optional trailing stop it moves as the price goes. Paper mode fills it on paper instead. It fires once. On autopilot it starts at once; when the user chose "ask", they approve it once on a card (that approval covers its fill). Checked now against the rules and the account, as if it opened at the level. You post here when it fires, fills, fails, closes on paper or expires. Use it for "buy BTC if it breaks 100k", "short ETH if it loses 3,000", "test a strategy on paper". Before setting one, read hyperliquid_candles: put the level at a real one (a recent high to break, a recent low to buy near) and the stop at least about 1.5 ATR away (its stopForLong / stopForShort), not a tight guess. A refusal says what\'s wrong and how to fix it, with the price now: tell the user that, with its numbers, without restating the rule another way.',
    inputSchema: STRATEGY,
  })
  createStrategy(input: StrategyInput, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_create_strategy', ctx, async () => {
      const reply = currentReply();
      await this.playbookCheck(!!input.paper, input);
      const review = await this.strategies.review(
        reply.userId,
        reply.agentId,
        input,
      );
      if (await this.autopilot(reply.userId, reply.agentId))
        return this.strategies.start(reply, review.input);
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'hyperliquid_create_strategy',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'hyperliquid_strategies',
    description:
      "This agent's strategies on Hyperliquid, newest first: each one's id, market, side, trigger, size, leverage, stops, paper or live, status (active: waiting for its trigger; open: filled and managed; done, failed, cancelled, expired), the fill, the stop now, and a paper one's result.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  listStrategies(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_strategies', ctx, async () => {
      const reply = currentReply();
      return {
        strategies: await this.strategies.list(reply.userId, reply.agentId),
      };
    });
  }

  @AgentFunction({
    name: 'hyperliquid_cancel_strategy',
    description:
      "Cancels one of this agent's strategies by its id (from hyperliquid_strategies), at once: one waiting for its trigger stops; a paper position closes at the price now; a live one stops trailing (the position and its stop loss stay: close it with hyperliquid_close_position).",
    inputSchema: objectSchema<{ strategyId: string }>(
      {
        strategyId: {
          type: 'string',
          description: "The strategy's id",
          maxLength: 40,
        },
      },
      ['strategyId'],
    ),
  })
  cancelStrategy(input: { strategyId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_cancel_strategy', ctx, async () => {
      const reply = currentReply();
      try {
        return await this.strategies.cancel(
          reply.userId,
          input.strategyId,
          reply.agentId,
        );
      } catch {
        throw new ToolInputError(
          'No strategy of yours has that id: list them with hyperliquid_strategies.',
        );
      }
    });
  }

  @AgentFunction({
    name: 'hyperliquid_set_tpsl',
    description:
      "Sets or moves an open position's take profit and/or stop loss on Hyperliquid, at once (no approval: it limits risk). \"none\" removes one. A stop loss the user's rules require can't be removed, or moved past their most to lose a trade.",
    inputSchema: objectSchema<{
      market: string;
      takeProfit?: string;
      stopLoss?: string;
    }>(
      {
        market: MARKET,
        takeProfit: {
          type: 'string',
          description: 'The take profit price, or "none" to remove it',
          maxLength: 20,
        },
        stopLoss: {
          type: 'string',
          description: 'The stop loss price, or "none" to remove it',
          maxLength: 20,
        },
      },
      ['market'],
    ),
  })
  tpsl(
    input: { market: string; takeProfit?: string; stopLoss?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_set_tpsl', ctx, () => {
      const reply = currentReply();
      return this.hyperliquid.setTpsl(reply.userId, reply.agentId, input);
    });
  }

  @AgentFunction({
    name: 'hyperliquid_close_position',
    description:
      'Closes an open position on Hyperliquid at market, all of it or a percentage, at once (no approval). When the user asks, or their strategy or a stop calls for it.',
    inputSchema: objectSchema<{ market: string; percent?: number }>(
      {
        market: MARKET,
        percent: {
          type: 'number',
          description:
            'How much of it to close, 1 to 100. All of it if not given.',
        },
      },
      ['market'],
    ),
  })
  close(
    input: { market: string; percent?: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_close_position', ctx, () =>
      this.hyperliquid.close(currentReply().userId, input),
    );
  }

  @AgentFunction({
    name: 'hyperliquid_close_all',
    description:
      'Closes every open position on Hyperliquid at market, at once (no approval). Only when the user asks.',
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  closeAll(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_close_all', ctx, () =>
      this.hyperliquid.closeAll(currentReply().userId),
    );
  }

  @AgentFunction({
    name: 'hyperliquid_cancel_order',
    description:
      "Cancels a waiting order on Hyperliquid (a limit entry, a take profit or stop loss) by its orderId from hyperliquid_account. A stop loss the user's rules require stays: move it with hyperliquid_set_tpsl.",
    inputSchema: objectSchema<{ market: string; orderId: number }>(
      {
        market: MARKET,
        orderId: { type: 'integer', description: "The order's id" },
      },
      ['market', 'orderId'],
    ),
  })
  cancel(
    input: { market: string; orderId: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('hyperliquid_cancel_order', ctx, () => {
      const reply = currentReply();
      return this.hyperliquid.cancel(reply.userId, reply.agentId, input);
    });
  }

  @AgentFunction({
    name: 'hyperliquid_set_rules',
    description:
      'Shows the user a form card for this agent\'s trading rules on Hyperliquid (replacing any): markets, sides, margin mode, most leverage, most a position and all positions may be worth, most open positions, daily loss limit, whether stop losses are required, optionally the most to lose a trade, and their strategy in words. Give only what the user has said (a trade they asked for names its market); leave out the rest, never fill in your own numbers: they complete every field on the card and save it. Don\'t ask for the rules in text first: this card is how they set them. It answers "pending"; once saved, new positions are checked against the rules in code, and you carry on with what they asked.',
    inputSchema: RULES,
  })
  setRules(input: RulesInput, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_set_rules', ctx, async () => {
      const reply = currentReply();
      const review = await this.hyperliquid.reviewRules(
        reply.userId,
        reply.agentId,
        input,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'hyperliquid_set_rules',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'hyperliquid_deposit',
    description:
      "Asks the user to approve depositing USDC to their Hyperliquid account from their Privy wallet, through Circle's CCTP: from Base, Arbitrum, Optimism, Ethereum or Polygon (Base unless the user names one; if Base doesn't hold enough, the first network that does). It arrives in seconds, less Circle's small fee. Their first deposit opens the account. They see a card. Once approved it's sent. If the wallet doesn't hold enough USDC on any of those networks, don't stop at saying so: show the wallet's deposit card (wallet_show_deposit, USDC on Base) and tell the user, in one line, how much to send and that you'll move it to Hyperliquid once it's there.",
    inputSchema: objectSchema<{ amount: string; from?: string }>(
      {
        amount: {
          type: 'string',
          description: 'How much USDC, as a plain number, e.g. "50"',
          maxLength: 20,
        },
        from: {
          type: 'string',
          enum: ['base', 'arbitrum', 'optimism', 'ethereum', 'polygon'],
          description:
            'The network the USDC is on, if the user named one. Leave out to use Base (or wherever there is enough).',
        },
      },
      ['amount'],
    ),
  })
  deposit(input: { amount: string; from?: string }, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_deposit', ctx, async () => {
      const reply = currentReply();
      const review = await this.hyperliquid.reviewDeposit(
        reply.userId,
        reply.agentId,
        input.amount,
        input.from,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'hyperliquid_deposit',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'hyperliquid_withdraw',
    description:
      "Asks the user to approve withdrawing USDC from their Hyperliquid account back to their Privy wallet, through Circle's CCTP: to Base (unless the user names Arbitrum, Optimism, Ethereum or Polygon). It arrives in about a minute, less Circle's small fee. Only what's free (not backing positions). They see a card.",
    inputSchema: objectSchema<{ amount: string; to?: string }>(
      {
        amount: {
          type: 'string',
          description: 'How much USDC, as a plain number, e.g. "50"',
          maxLength: 20,
        },
        to: {
          type: 'string',
          enum: ['base', 'arbitrum', 'optimism', 'ethereum', 'polygon'],
          description:
            'The network to receive it on, if the user named one. Leave out for Base.',
        },
      },
      ['amount'],
    ),
  })
  withdraw(input: { amount: string; to?: string }, ctx: AgentFunctionContext) {
    return this.runner.run('hyperliquid_withdraw', ctx, async () => {
      const reply = currentReply();
      const review = await this.hyperliquid.reviewWithdraw(
        reply.userId,
        input.amount,
        input.to,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'hyperliquid_withdraw',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
