import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import {
  INTERVALS,
  summarize,
  type Interval,
} from '../integrations/hyperliquid/hyperliquid-candles.js';
import { findIdeas } from '../integrations/hyperliquid/hyperliquid-ideas.js';
import { priceWords } from '../integrations/hyperliquid/hyperliquid-markets.js';
import { Hyperliquid } from '../integrations/hyperliquid/hyperliquid.service.js';
import {
  IntegrationTools,
  ToolInputError,
} from '../integrations/integration-tools.js';
import { currentReply } from '../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../tools/tool-schema.js';
import type { SessionRole, SessionRules } from './session-book.js';
import { SESSION_READ, roleTools } from './session-scope.js';
import { TradingSessionsService } from './trading-sessions.service.js';

const MARKET_PROP = {
  type: 'string',
  description: 'The market, e.g. "BTC" or "xyz:GOLD" (one of the session\'s)',
  maxLength: 40,
} satisfies ToolProp;

const PRICE_PROP = (what: string) =>
  ({ type: 'number', description: what }) satisfies ToolProp;

const REASON_PROP = {
  type: 'string',
  description: 'Why, in a sentence (kept with the trade for the user to read)',
  maxLength: 500,
} satisfies ToolProp;

type OpenInput = {
  market: string;
  side: 'long' | 'short';
  marginUsd: number;
  leverage: number;
  stopLoss?: number;
  takeProfit?: number;
  reason: string;
};

type ReviewInput = {
  proposalId?: string;
  approve: boolean;
  note: string;
  marginUsd?: number;
  leverage?: number;
  stopLoss?: number;
  takeProfit?: number;
};

type WatchInput = {
  market: string;
  trigger: 'above' | 'below';
  price: number;
  side: 'long' | 'short';
  note: string;
  hours?: number;
};

/**
 * The agents' tools in a trading session (trading-sessions.service.ts):
 * where it stands, the markets, and, by role, trading within its limits.
 * Only offered in a chat where a session runs (session-scope.ts); each
 * call checks again that one does and that the agent's role allows it.
 */
@Injectable()
@Can.Anyone()
export class SessionTools {
  constructor(
    private readonly sessions: TradingSessionsService,
    private readonly hyperliquid: Hyperliquid,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'session_status',
    description:
      "Where the trading session stands: equity, the result so far, what's free for new trades, open positions with their stops and results, time left, and its limits.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  status(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('session_status', ctx, async () => {
      const { session } = await this.inSession('session_status');
      return this.sessions.status(session);
    });
  }

  @AgentFunction({
    name: 'session_scan',
    description:
      "Scans the session's markets: each one's price, 24h move, funding, hourly trend and range (ATR), and the best setups found in its hourly candles, scored 0-100, with entry, stop and target. Start a round with it.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  scan(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('session_scan', ctx, async () => {
      const { session } = await this.inSession('session_scan');
      const rules = session.rules as unknown as SessionRules;
      if (!rules.markets.length)
        return {
          markets: [],
          note: 'The session has no markets yet: the scout picks them (session_scout, session_add_market).',
        };
      const markets = await Promise.all(
        rules.markets.map(async (name) => {
          const [market, candles] = await Promise.all([
            this.hyperliquid.market(name),
            this.hyperliquid.candles(name, '1h', 100),
          ]);
          const summary = summarize(candles.candles);
          const ideas = findIdeas(market.name, candles.candles).slice(0, 2);
          const price = market.midPx ?? market.markPx;
          return {
            market: market.name,
            price: priceWords(price),
            ...(market.prevDayPx && {
              change24h: `${(((price - market.prevDayPx) / market.prevDayPx) * 100).toFixed(2)}%`,
            }),
            ...(market.funding !== undefined && {
              fundingPerHour: `${(market.funding * 100).toFixed(4)}%`,
            }),
            hourly: summary && {
              trend: summary.trend ?? 'unclear',
              atrPercent: summary.atrPercent,
              recentHigh: priceWords(summary.recentHigh),
              recentLow: priceWords(summary.recentLow),
              sma20: summary.sma20,
              sma50: summary.sma50,
            },
            setups: ideas.map((i) => ({
              setup: i.name,
              side: i.side,
              entry: `${i.trigger} ${i.triggerPrice}`,
              stopLoss: i.stopLoss,
              takeProfit: i.takeProfit,
              score: i.score,
              rewardRisk: i.rewardRisk,
              why: i.reason,
            })),
          };
        }),
      );
      const best = markets
        .flatMap((m) => m.setups.map((s) => ({ market: m.market, ...s })))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      return { markets, bestSetups: best };
    });
  }

  @AgentFunction({
    name: 'session_candles',
    description:
      "A closer look at one market: its candles' summary (trend, averages, range, recent high and low, suggested stops) on a time frame, and the setups in them.",
    inputSchema: objectSchema<{ market: string; interval?: Interval }>(
      {
        market: MARKET_PROP,
        interval: {
          type: 'string',
          description: 'The candle size (1h by default)',
          enum: INTERVALS,
        },
      },
      ['market'],
    ),
  })
  candles(
    input: { market: string; interval?: Interval },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('session_candles', ctx, async () => {
      await this.inSession('session_candles');
      const found = await this.hyperliquid.candles(
        input.market,
        input.interval ?? '1h',
        100,
      );
      return {
        market: found.market,
        interval: found.interval,
        summary: summarize(found.candles),
        setups: findIdeas(found.market, found.candles)
          .slice(0, 3)
          .map((i) => ({
            setup: i.name,
            side: i.side,
            entry: `${i.trigger} ${i.triggerPrice}`,
            stopLoss: i.stopLoss,
            takeProfit: i.takeProfit,
            score: i.score,
            why: i.reason,
          })),
      };
    });
  }

  @AgentFunction({
    name: 'session_open_position',
    description:
      "Opens a position for the session at the price now (trader only). Give the margin to put up and the leverage: its size is margin × leverage. Every position gets a stop at or inside the session's loss limit; give a tighter one if the chart calls for it. Refused, with why, if it breaks a limit.",
    inputSchema: objectSchema<OpenInput>(
      {
        market: MARKET_PROP,
        side: {
          type: 'string',
          description: 'Long or short',
          enum: ['long', 'short'],
        },
        marginUsd: { type: 'number', description: 'Margin to put up, in USD' },
        leverage: { type: 'integer', description: 'Leverage, e.g. 3' },
        stopLoss: PRICE_PROP(
          'Stop loss price (optional: the session limit applies otherwise)',
        ),
        takeProfit: PRICE_PROP('Take profit price (optional)'),
        reason: REASON_PROP,
      },
      ['market', 'side', 'marginUsd', 'leverage', 'reason'],
    ),
  })
  open(input: OpenInput, ctx: AgentFunctionContext) {
    return this.runner.run('session_open_position', ctx, async () => {
      const { session, agentId } = await this.inSession(
        'session_open_position',
      );
      return this.sessions.open(session, agentId, input);
    });
  }

  @AgentFunction({
    name: 'session_propose_trade',
    description:
      "Proposes a trade to the session's risk manager (trader only, when the crew has one): checked against the limits now, then opened only once they approve it (session_review_trade). Tag the risk manager in your reply so they review it.",
    inputSchema: objectSchema<OpenInput>(
      {
        market: MARKET_PROP,
        side: {
          type: 'string',
          description: 'Long or short',
          enum: ['long', 'short'],
        },
        marginUsd: { type: 'number', description: 'Margin to put up, in USD' },
        leverage: { type: 'integer', description: 'Leverage, e.g. 3' },
        stopLoss: PRICE_PROP(
          'Stop loss price (optional: the session limit applies otherwise)',
        ),
        takeProfit: PRICE_PROP('Take profit price (optional)'),
        reason: REASON_PROP,
      },
      ['market', 'side', 'marginUsd', 'leverage', 'reason'],
    ),
  })
  propose(input: OpenInput, ctx: AgentFunctionContext) {
    return this.runner.run('session_propose_trade', ctx, async () => {
      const { session, agentId } = await this.inSession(
        'session_propose_trade',
      );
      return this.sessions.propose(session, agentId, input);
    });
  }

  @AgentFunction({
    name: 'session_review_trade',
    description:
      'Decides on a trade the trader proposed (risk manager only): approve it, and it opens now, or reject it with your reason. Approving, you can make it less risky: smaller margin, lower leverage, a tighter stop, or another target. Without a proposalId, the latest one waiting. Then tag the trader with the outcome.',
    inputSchema: objectSchema<ReviewInput>(
      {
        proposalId: {
          type: 'string',
          description:
            'The proposal (session_status lists those waiting); the latest if left out',
          maxLength: 40,
        },
        approve: {
          type: 'boolean',
          description: 'True to open it, false to reject it',
        },
        note: {
          type: 'string',
          description:
            'Your reasoning, in a sentence or two (kept with the trade)',
          maxLength: 500,
        },
        marginUsd: {
          type: 'number',
          description: 'A smaller margin, in USD (optional)',
        },
        leverage: {
          type: 'integer',
          description: 'A lower leverage (optional)',
        },
        stopLoss: PRICE_PROP('A tighter stop loss (optional)'),
        takeProfit: PRICE_PROP('Another take profit (optional)'),
      },
      ['approve', 'note'],
    ),
  })
  review(input: ReviewInput, ctx: AgentFunctionContext) {
    return this.runner.run('session_review_trade', ctx, async () => {
      const { session, agentId } = await this.inSession('session_review_trade');
      return this.sessions.review(session, agentId, input);
    });
  }

  @AgentFunction({
    name: 'session_watch',
    description:
      "Watches a price for an idea that isn't ready yet (analyst only): when the market goes above or below it, the traders are woken with your idea. E.g. a breakout above a recent high, or a pullback to support. Setting the same market and side again replaces the old watch.",
    inputSchema: objectSchema<WatchInput>(
      {
        market: MARKET_PROP,
        trigger: {
          type: 'string',
          description:
            'Wake the traders when the price goes above or below the level',
          enum: ['above', 'below'],
        },
        price: { type: 'number', description: 'The level' },
        side: {
          type: 'string',
          description: 'The trade it would be: long or short',
          enum: ['long', 'short'],
        },
        note: {
          type: 'string',
          description:
            'The plan for the traders: entry, stop, target and why, in a few lines',
          maxLength: 500,
        },
        hours: {
          type: 'number',
          description:
            'How long to watch, in hours (3 if left out; never past the session end)',
        },
      },
      ['market', 'trigger', 'price', 'side', 'note'],
    ),
  })
  watch(input: WatchInput, ctx: AgentFunctionContext) {
    return this.runner.run('session_watch', ctx, async () => {
      const { session, agentId } = await this.inSession('session_watch');
      return this.sessions.watch(session, agentId, input);
    });
  }

  @AgentFunction({
    name: 'session_scout',
    description:
      'Scans all of Hyperliquid for where to trade (scout only): the busiest liquid markets, the biggest movers in 24 hours and the most crowded funding, with price, move, funding, daily volume and max leverage, each marked if the session trades it already.',
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  scoutMarkets(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('session_scout', ctx, async () => {
      const { session } = await this.inSession('session_scout');
      return this.sessions.scout(session);
    });
  }

  @AgentFunction({
    name: 'session_add_market',
    description:
      'Adds a market for the session to trade (scout only): it must trade enough each day to get in and out. Then tag the analyst with why.',
    inputSchema: objectSchema<{ market: string; why: string }>(
      { market: MARKET_PROP, why: REASON_PROP },
      ['market', 'why'],
    ),
  })
  addMarket(input: { market: string; why: string }, ctx: AgentFunctionContext) {
    return this.runner.run('session_add_market', ctx, async () => {
      const { session } = await this.inSession('session_add_market');
      return this.sessions.addMarket(session, input);
    });
  }

  @AgentFunction({
    name: 'session_drop_market',
    description:
      "Drops a market from the session (scout only), e.g. one that's gone quiet: not while the session holds a position in it or a trade on it waits for review. Its watches go with it.",
    inputSchema: objectSchema<{ market: string; why: string }>(
      { market: MARKET_PROP, why: REASON_PROP },
      ['market', 'why'],
    ),
  })
  dropMarket(
    input: { market: string; why: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('session_drop_market', ctx, async () => {
      const { session } = await this.inSession('session_drop_market');
      return this.sessions.dropMarket(session, input);
    });
  }

  @AgentFunction({
    name: 'session_close_position',
    description:
      "Closes the session's position in a market at the price now (trader or risk manager).",
    inputSchema: objectSchema<{ market: string; reason: string }>(
      { market: MARKET_PROP, reason: REASON_PROP },
      ['market', 'reason'],
    ),
  })
  close(input: { market: string; reason: string }, ctx: AgentFunctionContext) {
    return this.runner.run('session_close_position', ctx, async () => {
      const { session } = await this.inSession('session_close_position');
      return this.sessions.close(session, input.market, 'agent', input.reason);
    });
  }

  @AgentFunction({
    name: 'session_protect',
    description:
      "Moves an open position's stop loss (only tighter than the session's loss limit: e.g. up to break-even on a winning long) or its take profit (trader or risk manager).",
    inputSchema: objectSchema<{
      market: string;
      stopLoss?: number;
      takeProfit?: number;
    }>(
      {
        market: MARKET_PROP,
        stopLoss: PRICE_PROP('New stop loss price'),
        takeProfit: PRICE_PROP('New take profit price'),
      },
      ['market'],
    ),
  })
  protect(
    input: { market: string; stopLoss?: number; takeProfit?: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('session_protect', ctx, async () => {
      const { session } = await this.inSession('session_protect');
      if (input.stopLoss === undefined && input.takeProfit === undefined)
        throw new ToolInputError('Give a new stop loss, take profit, or both.');
      return this.sessions.protect(session, input.market, input);
    });
  }

  /** The session running in this chat, if this agent's role may use `tool`. */
  private async inSession(tool: string) {
    const reply = currentReply();
    const session = await this.sessions.runningIn(reply.conversationId);
    if (!session)
      throw new ToolInputError('No trading session is running in this chat.');
    const role: SessionRole | undefined = this.sessions.roleOf(
      session,
      reply.agentId,
    );
    const reviewed = this.sessions.hasReviewer(session);
    if (
      !(SESSION_READ as readonly string[]).includes(tool) &&
      !(role && roleTools(role, reviewed).includes(tool))
    )
      throw new ToolInputError(
        tool === 'session_open_position' && role === 'trader'
          ? 'This crew has a risk manager: propose the trade with session_propose_trade and tag them.'
          : role
            ? `As the session's ${role === 'risk' ? 'risk manager' : role}, that isn't your job: tag the teammate whose job it is.`
            : 'You have no role in this session: leave trading to the team.',
      );
    return { session, agentId: reply.agentId };
  }
}
