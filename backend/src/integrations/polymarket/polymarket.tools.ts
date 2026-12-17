import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import type { HistoryRange } from './polymarket.api.js';
import {
  DEPOSIT_NETWORKS,
  MIN_LIVE_BET_USD,
  PolymarketLive,
} from './polymarket-live.js';
import { PolymarketSettler } from './polymarket-settle.js';
import { AUTONOMY, RULES_CEILING_USD } from './prediction-rules.js';
import {
  marketLink,
  MAX_BET_USD,
  MIN_BET_USD,
  Polymarket,
  PREDICTION_CATEGORIES,
  type PredictionCategory,
  VENUE,
} from './polymarket.service.js';

const RANGES: HistoryRange[] = ['1d', '1w', '1m', 'max'];
const MAX_EVENTS = 10;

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
    private readonly live: PolymarketLive,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly settler: PolymarketSettler,
  ) {}

  @AgentFunction({
    name: 'polymarket_search',
    description:
      "Finds open prediction markets on Polymarket about a topic (an election, the Fed, a match, a launch…), or with no topic the most traded today (in a category: sports, crypto, politics, tech, commodities or weather), shown to the user as cards they can bet on from. Each event has its markets, likeliest first: each market's id, question, outcomes with their price (the chance the market gives it, 0 to 1: 0.62 is 62%), volume, the day's move and when it's decided. Prices are what traders pay, not facts or predictions of makbots: say them as \"the market gives it 62%\". Use it before polymarket_market or a paper bet, to find the market's id.",
    inputSchema: objectSchema<{
      query?: string;
      category?: PredictionCategory;
      limit?: number;
    }>(
      {
        category: {
          type: 'string',
          enum: [...PREDICTION_CATEGORIES],
          description:
            'With no topic: the most traded today in this Polymarket category. Only when the user names one ("/odds sports").',
        },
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
  search(
    input: { query?: string; category?: PredictionCategory; limit?: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('polymarket_search', ctx, async () => {
      const limit = Math.min(
        Math.max(Math.floor(input.limit ?? 5), 1),
        MAX_EVENTS,
      );
      const category = PREDICTION_CATEGORIES.find((c) => c === input.category);
      const events = await this.polymarket.search(input.query, limit, category);
      return {
        shown:
          "The user sees these markets as cards with their odds. Don't repeat the list: say what stands out in a line or two.",
        venue: VENUE,
        venueName: 'Polymarket',
        query: input.query?.trim() || null,
        category: input.query?.trim() ? null : (category ?? null),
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
    name: 'polymarket_opportunities',
    description:
      'A brief of prediction markets worth a look today on Polymarket, picked in code from the most traded open ones (in a category, or about a topic, if given): odds that moved a lot today, markets decided within three days that are still open, near coin flips with real money on them, and the busiest today. Shown to the user as cards they can bet on from, each with why it was picked. The picks are what stands out, not advice or predictions of makbots.',
    inputSchema: objectSchema<{
      category?: PredictionCategory;
      query?: string;
      limit?: number;
    }>(
      {
        category: {
          type: 'string',
          enum: [...PREDICTION_CATEGORIES],
          description:
            'Only this Polymarket category, when the user names one ("/opportunities predictions sports").',
        },
        query: {
          type: 'string',
          description:
            'Only markets about this topic, in a few words, when the user names one that isn\'t a category ("/opportunities predictions fed rates").',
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
  opportunities(
    input: { category?: PredictionCategory; query?: string; limit?: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('polymarket_opportunities', ctx, async () => {
      const limit = Math.min(
        Math.max(Math.floor(input.limit ?? 5), 1),
        MAX_EVENTS,
      );
      const category = PREDICTION_CATEGORIES.find((c) => c === input.category);
      const query = input.query?.trim() || undefined;
      const events = await this.polymarket.opportunities(
        limit,
        query ? undefined : category,
        query,
      );
      return {
        shown:
          'The user sees these markets as cards, each with why it was picked. Don\'t repeat the list: in two or three sentences, say which stands out and why, with odds as "the market gives it 62%", never as facts.',
        venue: VENUE,
        venueName: 'Polymarket',
        query: query ?? null,
        category: query ? null : (category ?? null),
        opportunities: true,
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
      "This agent's positions on Polymarket, paper and live (each says which): open ones with what they're worth at today's price and the result so far, then the latest closed (sold or decided) with their result.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  positions(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_positions', ctx, async () => {
      const reply = currentReply();
      await this.settler.beforeRead(reply.userId);
      return {
        venue: VENUE,
        venueName: 'Polymarket',
        ...(await this.polymarket.positions(reply.userId, reply.agentId)),
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_account',
    description:
      "The user's live Polymarket account: whether it's connected and set up, its Deposit Wallet, its pUSD (what live bets are paid from), and this agent's betting rules. Read it before a live bet, or when the user asks what they have there.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  account(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_account', ctx, async () => {
      const reply = currentReply();
      const [account, rules] = await Promise.all([
        this.live.view(reply.userId),
        this.live.rules(reply.userId, reply.agentId),
      ]);
      return {
        account,
        rules:
          rules ?? 'None set yet: polymarket_set_rules before any live bet.',
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_bet',
    description: `A live bet on Polymarket, with the user's real money (pUSD in their Polymarket account): buys an outcome at market, at most 2 cents a share above the book's price now. A winning share pays $1 when the market is decided, a losing one $0; makbots redeems winnings and you post the result here. It must fit the betting rules the user set for this agent (a bet, a day, all open bets); a refusal says which rule, so change the ask or tell the user, never work around it. On autopilot (the rules' autonomy) it's placed at once and answers with the fill; when the user chose "ask", they see a card to approve and it answers "pending". Only bets the user asked for, or that their stated plan calls for: never on your own hunch. At least $${MIN_LIVE_BET_USD}. Read the market first (polymarket_market). For practice without money, polymarket_paper_buy.`,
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
          description: 'How many dollars to bet, fees included, e.g. 10',
        },
      },
      ['marketId', 'outcome', 'amountUsd'],
    ),
  })
  bet(
    input: { marketId: string; outcome: string; amountUsd: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('polymarket_bet', ctx, async () => {
      const reply = currentReply();
      const review = await this.live.reviewBet(
        reply.userId,
        reply.agentId,
        input,
      );
      const rules = await this.live.rules(reply.userId, reply.agentId);
      if (rules?.autonomy !== 'ask')
        return {
          venue: VENUE,
          venueName: 'Polymarket',
          paper: false,
          autopilot:
            'Placed on autopilot, within the rules: tell the user what filled.',
          ...(await this.live.bet(reply, review.input)),
        };
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'polymarket_bet',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'polymarket_sell',
    description:
      "Sells a whole open live position on Polymarket at market (at most 2 cents a share below the best bids now), closing it with its result; if buyers want only part, what's left stays open. No approval: it only takes risk off. When the user asks, or their stated plan calls for it. The position's id is in polymarket_positions. Paper positions: polymarket_paper_sell.",
    inputSchema: objectSchema<{ positionId: string }>(
      {
        positionId: {
          type: 'string',
          description: 'The live position id, from polymarket_positions',
          maxLength: 36,
        },
      },
      ['positionId'],
    ),
  })
  sell(input: { positionId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_sell', ctx, async () => {
      const reply = currentReply();
      return {
        venue: VENUE,
        venueName: 'Polymarket',
        paper: false,
        ...(await this.live.sell(reply.userId, input.positionId)),
      };
    });
  }

  @AgentFunction({
    name: 'polymarket_set_rules',
    description: `Shows the user a form card for this agent's betting rules on Polymarket (replacing any): the most one bet, a day of bets (UTC) and all open bets together may cost, in USD, and whether bets within them go through on their own ("autopilot") or each waits for approval ("ask"). Give only what the user has said; leave out the rest, never fill in your own numbers: they complete every field on the card and save it. Don't ask for the rules in text first: this card is how they set them. It answers "pending"; once saved, live bets are checked against them in code. Up to $${RULES_CEILING_USD.toLocaleString('en-US')} each.`,
    inputSchema: objectSchema<{
      maxBetUsd?: number;
      maxDailyUsd?: number;
      maxOpenUsd?: number;
      autonomy?: string;
    }>(
      {
        maxBetUsd: {
          type: 'number',
          description: 'The most one bet may cost, in USD, if the user said',
        },
        maxDailyUsd: {
          type: 'number',
          description:
            'The most a day of bets may cost, in USD, if the user said',
        },
        maxOpenUsd: {
          type: 'number',
          description:
            'The most all open bets together may have cost, in USD, if the user said',
        },
        autonomy: {
          type: 'string',
          enum: [...AUTONOMY],
          description:
            '"autopilot": bets within the rules go through at once; "ask": each waits for approval. Only if the user said',
        },
      },
      [],
    ),
  })
  setRules(
    input: {
      maxBetUsd?: number;
      maxDailyUsd?: number;
      maxOpenUsd?: number;
      autonomy?: string;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('polymarket_set_rules', ctx, async () => {
      const reply = currentReply();
      const before = await this.live.rules(reply.userId, reply.agentId);
      // The card starts from what's set, with what the user said on top.
      const draft = { ...before, ...input };
      const missing = ['maxBetUsd', 'maxDailyUsd', 'maxOpenUsd'].filter(
        (k) => draft[k as keyof typeof draft] === undefined,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'polymarket_set_rules',
        input: {
          predictionRules: { autonomy: 'autopilot', ...draft },
          ...(missing.length && { missing }),
        },
        title: 'Betting rules on Polymarket',
        detail: missing.length
          ? 'The user completes the rules on the card.'
          : this.live.reviewRules(draft).detail,
      });
    });
  }

  @AgentFunction({
    name: 'polymarket_deposit',
    description: `Asks the user to approve adding USDC to their Polymarket account from their Privy wallet, through Polymarket's bridge: from ${DEPOSIT_NETWORKS.join(', ')} (Base unless the user names one; if Base doesn't hold enough, the first that does). It arrives as pUSD in a few minutes. They see a card; once approved it's sent.`,
    inputSchema: objectSchema<{ amount: string; from?: string }>(
      {
        amount: {
          type: 'string',
          description: 'How much USDC, as a plain number, e.g. "50"',
          maxLength: 20,
        },
        from: {
          type: 'string',
          enum: [...DEPOSIT_NETWORKS],
          description:
            'The network the USDC is on, if the user named one. Leave out to use Base (or wherever there is enough).',
        },
      },
      ['amount'],
    ),
  })
  deposit(input: { amount: string; from?: string }, ctx: AgentFunctionContext) {
    return this.runner.run('polymarket_deposit', ctx, async () => {
      const reply = currentReply();
      const review = await this.live.reviewDeposit(
        reply.userId,
        reply.agentId,
        input.amount,
        input.from,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'polymarket_deposit',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
