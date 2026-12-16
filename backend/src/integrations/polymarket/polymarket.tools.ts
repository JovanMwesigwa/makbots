import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import type { HistoryRange } from './polymarket.api.js';
import {
  marketLink,
  MAX_BET_USD,
  MIN_BET_USD,
  Polymarket,
  VENUE,
} from './polymarket.service.js';

const RANGES: HistoryRange[] = ['1d', '1w', '1m', 'max'];
const MAX_EVENTS = 8;

const MARKET_ID = {
  type: 'string',
  description:
    'The market\'s id, as polymarket_search gives it (a number, e.g. "516710")',
  maxLength: 12,
} as const;

@Injectable()
@Can.Anyone()
export class PolymarketTools {
  constructor(
    private readonly polymarket: Polymarket,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'polymarket_search',
    description:
      "Finds open prediction markets on Polymarket about a topic (an election, the Fed, a match, a launch…), or with no topic the most traded today, shown to the user as cards. Each event has its markets, likeliest first: each market's id, question, outcomes with their price (the chance the market gives it, 0 to 1: 0.62 is 62%), volume, the day's move and when it's decided. Prices are what traders pay, not facts or predictions of makbots: say them as \"the market gives it 62%\". Use it before polymarket_market or a paper bet, to find the market's id.",
    inputSchema: objectSchema<{ query?: string; limit?: number }>(
      {
        query: {
          type: 'string',
          description:
            'The topic in a few words, e.g. "fed rate march", "world cup winner". Leave out for the most traded markets today.',
          maxLength: 120,
        },
        limit: {
          type: 'integer',
          description: `How many events, 1 to ${MAX_EVENTS}. 5 if not given.`,
        },
      },
      [],
    ),
  })
  search(input: { query?: string; limit?: number }, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_search', ctx, async () => {
      const limit = Math.min(
        Math.max(Math.floor(input.limit ?? 5), 1),
        MAX_EVENTS,
      );
      const events = await this.polymarket.search(input.query, limit);
      return {
        shown:
          "The user sees these markets as cards with their odds. Don't repeat the list: say what stands out in a line or two.",
        venue: VENUE,
        venueName: 'Polymarket',
        query: input.query?.trim() || null,
        events: events.map((e) => ({
          ...e,
          url: e.slug
            ? `https://polymarket.com/event/${e.slug}`
            : 'https://polymarket.com',
        })),
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_market',
    description:
      "One Polymarket market in detail, shown to the user as a chart: its outcomes and prices, an outcome's price history over a range (how the market's odds moved), the best bid and ask now, volume, liquidity and when it's decided. Read it before suggesting a paper bet.",
    inputSchema: objectSchema<{
      marketId: string;
      outcome?: string;
      range?: HistoryRange;
    }>(
      {
        marketId: MARKET_ID,
        outcome: {
          type: 'string',
          description:
            'Whose price history: "Yes", "No" or a named outcome. The first outcome if not given.',
          maxLength: 80,
        },
        range: {
          type: 'string',
          enum: RANGES,
          description: 'History over 1d, 1w (default), 1m or max',
        },
      },
      ['marketId'],
    ),
  })
  market(
    input: { marketId: string; outcome?: string; range?: HistoryRange },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('polymarket_market', ctx, async () => {
      const found = await this.polymarket.marketDetail(
        input.marketId,
        input.outcome,
        input.range ?? '1w',
      );
      return {
        shown:
          "The user sees this market and its odds' history as a chart. Don't list prices from it: say what matters in a line or two.",
        venue: VENUE,
        venueName: 'Polymarket',
        url: marketLink(found.market.slug),
        ...found,
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_paper_buy',
    description: `A paper bet on Polymarket: no money moves. Buys an outcome with pretend dollars at what the real order book would fill now (walking its asks), and keeps it until the user sells it or the market is decided: a winning share pays $1, a losing one $0. makbots settles it in code and you post the result here. Only when the user asks for this bet (the market, the outcome and the amount): never place one on your own. ${MIN_BET_USD} to ${MAX_BET_USD} USD. A second bet on the same outcome adds to the position.`,
    inputSchema: objectSchema<{
      marketId: string;
      outcome: string;
      amountUsd: number;
    }>(
      {
        marketId: MARKET_ID,
        outcome: {
          type: 'string',
          description: 'The outcome to back: "Yes", "No" or a named one',
          maxLength: 80,
        },
        amountUsd: {
          type: 'number',
          description: 'How many (paper) dollars to spend, e.g. 25',
        },
      },
      ['marketId', 'outcome', 'amountUsd'],
    ),
  })
  paperBuy(
    input: { marketId: string; outcome: string; amountUsd: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('polymarket_paper_buy', ctx, async () => {
      const reply = currentReply();
      const bought = await this.polymarket.paperBuy(reply, input);
      return {
        venue: VENUE,
        venueName: 'Polymarket',
        paper: true,
        ...bought,
        bet: Polymarket.fillWords(bought.position.outcome, bought.fill),
        note: bought.fill.partial
          ? 'The book ran out before the whole amount filled: say how much did.'
          : 'Filled on paper at the real order book. Say what was bought in a line.',
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_paper_sell',
    description:
      "Sells a whole open paper position on Polymarket at what buyers pay now (walking the real book's bids), closing it with its result. Only when the user asks. The position's id is in polymarket_positions.",
    inputSchema: objectSchema<{ positionId: string }>(
      {
        positionId: {
          type: 'string',
          description: 'The position id, from polymarket_positions',
          maxLength: 36,
        },
      },
      ['positionId'],
    ),
  })
  paperSell(input: { positionId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_paper_sell', ctx, async () => {
      const reply = currentReply();
      return {
        venue: VENUE,
        venueName: 'Polymarket',
        paper: true,
        ...(await this.polymarket.paperSell(reply.userId, input.positionId)),
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_positions',
    description:
      "This agent's paper positions on Polymarket: open ones with what they're worth at today's price and the result so far, then the latest closed (sold or decided) with their result.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  positions(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_positions', ctx, async () => {
      const reply = currentReply();
      return {
        venue: VENUE,
        venueName: 'Polymarket',
        paper: true,
        ...(await this.polymarket.positions(reply.userId, reply.agentId)),
      };
    });
  }
}
