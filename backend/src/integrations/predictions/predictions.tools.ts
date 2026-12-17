import { PrismaService } from '../../prisma/prisma.service.js';
import { checkTrade, tradingScope } from '../../playbooks/trading-scope.js';
import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { GrantsService } from '../grants/grants.service.js';
import {
  IntegrationTools,
  NeedsAccessError,
  ToolInputError,
} from '../integration-tools.js';
import { PredictionCompare } from './prediction-compare.js';
import { PredictionLive } from './prediction-live.js';
import { AUTONOMY, RULES_CEILING_USD } from './prediction-rules.js';
import { PredictionSettler } from './prediction-settle.js';
import {
  HISTORY_RANGES,
  PREDICTION_CATEGORIES,
  type HistoryRange,
  type PredictionCategory,
} from './prediction-venue.js';
import { PredictionVenues } from './prediction-venues.js';
import {
  MAX_BET_USD,
  MIN_BET_USD,
  Predictions,
  type VenueEvent,
} from './predictions.service.js';
import {
  LIMITLESS_ON,
  PREDICTION_PERMISSIONS,
  PREDICTION_VENUE_KEYS,
  PREDICTION_VENUE_NAMES,
} from './prediction-permissions.js';

/** The tools that move money: only on a venue that takes live bets. */
const MONEY_TOOLS: readonly string[] = [
  ...PREDICTION_PERMISSIONS.trade,
  ...PREDICTION_PERMISSIONS.funds,
];

const MAX_EVENTS = 10;
/** Shared events compared at most. */
const MAX_COMPARED = 5;

/** The venues' keys, for the tools' schemas (PredictionVenues checks them against the venues there are). */
const VENUE = {
  type: 'string',
  enum: [...PREDICTION_VENUE_KEYS],
  description: `The venue: ${PREDICTION_VENUE_KEYS.map((k) => `"${k}"`).join(' or ')}, as prediction_search gives it. Leave out when the agent can use only one.`,
} as const;

const MARKET_ID = {
  type: 'string',
  description: `The market's id on its venue, as prediction_search gives it (Polymarket: a number, e.g. "516710"${LIMITLESS_ON ? '; Limitless: a slug, e.g. "sevilla-1797238803293"' : ''})`,
  maxLength: 120,
} as const;

const ODDS =
  'Prices are what traders pay, not facts or predictions of makbots: say them as "the market gives it 62%".';

@Injectable()
@Can.Anyone()
export class PredictionTools {
  constructor(
    private readonly predictions: Predictions,
    private readonly live: PredictionLive,
    private readonly venues: PredictionVenues,
    private readonly grants: GrantsService,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly settler: PredictionSettler,
    private readonly compareService: PredictionCompare,
    private readonly prisma: PrismaService,
  ) {}

  /** In a trading playbook's chat, a bet is held to the playbook in code (trading-scope.ts). */
  private async playbookCheck(paper: boolean, amountUsd: number) {
    const scope = await tradingScope(
      this.prisma,
      currentReply().conversationId,
    );
    checkTrade(scope, { paper, usd: amountUsd });
  }

  @AgentFunction({
    name: 'prediction_search',
    description: `Finds open prediction markets about a topic (an election, the Fed, a match, a launch…), or with no topic the most traded now (in a category: ${PREDICTION_CATEGORIES.join(', ')}), on the venues the user connected (Polymarket, Limitless), shown to the user as cards they can bet on from. Each event has its venue and its markets, likeliest first: each market's id, question, outcomes with their price (the chance the market gives it, 0 to 1: 0.62 is 62%), volume, the day's move and when it's decided. ${ODDS} Use it before prediction_market or a bet, to find the market's id and venue. Leave out the venue to search every one the agent can use.`,
    inputSchema: objectSchema<{
      venue?: string;
      query?: string;
      category?: PredictionCategory;
      limit?: number;
    }>(
      {
        venue: {
          ...VENUE,
          description:
            'Only this venue, when the user names one. Leave out to search every venue the agent can use.',
        },
        category: {
          type: 'string',
          enum: [...PREDICTION_CATEGORIES],
          description:
            'With no topic: the most traded now in this category. Only when the user names one ("/odds sports").',
        },
        query: {
          type: 'string',
          description:
            'The topic in a few words, e.g. "fed rate march", "world cup winner". Leave out for the most traded markets now.',
          maxLength: 120,
        },
        limit: {
          type: 'integer',
          description: `How many events per venue, 1 to ${MAX_EVENTS}. 5 if not given.`,
        },
      },
      [],
    ),
  })
  search(
    input: {
      venue?: string;
      query?: string;
      category?: PredictionCategory;
      limit?: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_search', ctx, async () => {
      const limit = clampLimit(input.limit);
      const category = PREDICTION_CATEGORIES.find((c) => c === input.category);
      const query = input.query?.trim() || undefined;
      const venues = await this.venuesFor('prediction_search', input.venue);
      const found = await this.eachVenue(venues, query, (v) =>
        this.predictions.search(v, query, limit, query ? undefined : category),
      );
      return {
        shown:
          "The user sees these markets as cards with their odds. Don't repeat the list: say what stands out in a line or two.",
        ...this.venueOf(venues),
        query: query ?? null,
        category: query ? null : (category ?? null),
        ...found,
      };
    });
  }

  @AgentFunction({
    name: 'prediction_opportunities',
    description:
      'A brief of prediction markets worth a look now, picked in code from the most traded open ones (in a category, or about a topic, if given) on the venues the user connected: odds that moved a lot today, markets decided within three days that are still open, near coin flips with real money on them, and the busiest. Shown to the user as cards they can bet on from, each with why it was picked. The picks are what stands out, not advice or predictions of makbots.',
    inputSchema: objectSchema<{
      venue?: string;
      category?: PredictionCategory;
      query?: string;
      limit?: number;
    }>(
      {
        venue: {
          ...VENUE,
          description:
            'Only this venue, when the user names one. Leave out for every venue the agent can use.',
        },
        category: {
          type: 'string',
          enum: [...PREDICTION_CATEGORIES],
          description:
            'Only this category, when the user names one ("/opportunities predictions sports").',
        },
        query: {
          type: 'string',
          description:
            'Only markets about this topic, in a few words, when the user names one that isn\'t a category ("/opportunities predictions fed rates").',
          maxLength: 120,
        },
        limit: {
          type: 'integer',
          description: `How many events per venue, 1 to ${MAX_EVENTS}. 5 if not given.`,
        },
      },
      [],
    ),
  })
  opportunities(
    input: {
      venue?: string;
      category?: PredictionCategory;
      query?: string;
      limit?: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_opportunities', ctx, async () => {
      const limit = clampLimit(input.limit);
      const category = PREDICTION_CATEGORIES.find((c) => c === input.category);
      const query = input.query?.trim() || undefined;
      const venues = await this.venuesFor(
        'prediction_opportunities',
        input.venue,
      );
      const found = await this.eachVenue(venues, query, (v) =>
        this.predictions.opportunities(
          v,
          limit,
          query ? undefined : category,
          query,
        ),
      );
      return {
        shown:
          'The user sees these markets as cards, each with why it was picked. Don\'t repeat the list: in two or three sentences, say which stands out and why, with odds as "the market gives it 62%", never as facts.',
        ...this.venueOf(venues),
        query: query ?? null,
        category: query ? null : (category ?? null),
        opportunities: true,
        ...found,
      };
    });
  }

  @AgentFunction({
    name: 'prediction_compare',
    description: `Lines up the same prediction markets across the venues the agent can use (Polymarket, Limitless…): events about a topic (or the most traded in a category: ${PREDICTION_CATEGORIES.join(', ')}) found on each venue and matched in code (a match by its teams, a price ladder by its thresholds, else by title, ending within two days), each shared bet with every venue's price and what buying costs there now (its best ask), the cheapest marked, and how far apart they are in points. Shown to the user as a card they can bet from at the best price. Also lists what only one venue has. Matches are proposals: before calling two markets the same bet, check both rules (each quote's rules, or prediction_market) — another price source or cutoff makes them different bets. ${ODDS} For what a given amount buys on each, use prediction_best_price.`,
    inputSchema: objectSchema<{
      query?: string;
      category?: PredictionCategory;
      limit?: number;
    }>(
      {
        query: {
          type: 'string',
          description:
            'The topic in a few words, e.g. "sevilla", "bitcoin december". Leave out for the most traded in a category.',
          maxLength: 120,
        },
        category: {
          type: 'string',
          enum: [...PREDICTION_CATEGORIES],
          description:
            'With no topic: compare the most traded now in this category.',
        },
        limit: {
          type: 'integer',
          description: `How many shared events, 1 to ${MAX_COMPARED}. 3 if not given.`,
        },
      },
      [],
    ),
  })
  compare(
    input: { query?: string; category?: PredictionCategory; limit?: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_compare', ctx, async () => {
      const query = input.query?.trim() || undefined;
      const category = PREDICTION_CATEGORIES.find((c) => c === input.category);
      if (!query && !category)
        throw new ToolInputError(
          'Give a topic (query) or a category to compare.',
        );
      if (this.venues.keys().length < 2)
        throw new ToolInputError(
          `Comparing prices needs a second prediction platform, and makbots has only ${PREDICTION_VENUE_NAMES} for now.`,
        );
      const venues = await this.venuesFor('prediction_compare');
      if (venues.length < 2) {
        const other = this.venues.keys().find((k) => k !== venues[0])!;
        throw new NeedsAccessError(
          other,
          `To compare prices on ${this.venues.get(other).name} with ${this.venues.get(venues[0]).name}'s.`,
          { tool: 'prediction_compare' },
        );
      }
      const limit = Math.min(
        Math.max(Math.floor(input.limit ?? 3), 1),
        MAX_COMPARED,
      );
      const found = await this.compareService.compare(
        venues,
        query,
        query ? undefined : category,
        limit,
      );
      return {
        shown:
          "The user sees these side by side on a card and can bet at the best price from it. Don't repeat the prices: say where the odds differ most and whether the rules match.",
        venues,
        query: query ?? null,
        category: query ? null : (category ?? null),
        ...found,
        note: found.comparisons.length
          ? 'Matched in code by teams, thresholds, title and end date: read both rules before treating them as the same bet.'
          : 'No event was found on more than one venue for this.',
      };
    });
  }

  @AgentFunction({
    name: 'prediction_best_price',
    description:
      "What an amount buys of the same bet on each venue now, walked through each venue's order book as a bet would fill: shares, average price, whether the book runs out, and what it pays if it wins, most shares first. The first is the best price for that amount (a cheaper top price can fill worse on a thin book). Places nothing: bet on the best venue next (prediction_paper_buy or prediction_bet with its venue, market and outcome). The legs come from prediction_compare.",
    inputSchema: objectSchema<{
      legs: { venue: string; marketId: string; outcome: string }[];
      amountUsd: number;
    }>(
      {
        legs: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          description:
            'The same bet on each venue: its venue, market id and outcome, as prediction_compare gives them.',
          items: {
            type: 'object',
            properties: {
              venue: VENUE,
              marketId: MARKET_ID,
              outcome: {
                type: 'string',
                description: 'The outcome on that venue ("Yes", "No", a team)',
                maxLength: 80,
              },
            },
            required: ['venue', 'marketId', 'outcome'],
            additionalProperties: false,
          },
        },
        amountUsd: {
          type: 'number',
          description: `Dollars to bet, ${MIN_BET_USD} to ${MAX_BET_USD}.`,
        },
      },
      ['legs', 'amountUsd'],
    ),
  })
  bestPrice(
    input: {
      legs: { venue: string; marketId: string; outcome: string }[];
      amountUsd: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_best_price', ctx, async () => {
      for (const leg of input.legs ?? [])
        await this.venuesFor('prediction_best_price', leg.venue);
      return this.compareService.bestPrice(input.legs ?? [], input.amountUsd);
    });
  }

  @AgentFunction({
    name: 'prediction_market',
    description:
      "One prediction market in detail, shown to the user as a chart: its outcomes and prices, an outcome's price history over a range (how the market's odds moved), the best bid and ask now, volume, liquidity and when it's decided. Read it before suggesting a bet.",
    inputSchema: objectSchema<{
      venue?: string;
      marketId: string;
      outcome?: string;
      range?: HistoryRange;
    }>(
      {
        venue: VENUE,
        marketId: MARKET_ID,
        outcome: {
          type: 'string',
          description:
            'Whose price history: "Yes", "No" or a named outcome. The first outcome if not given.',
          maxLength: 80,
        },
        range: {
          type: 'string',
          enum: HISTORY_RANGES,
          description: 'History over 1d, 1w (default), 1m or max',
        },
      },
      ['marketId'],
    ),
  })
  market(
    input: {
      venue?: string;
      marketId: string;
      outcome?: string;
      range?: HistoryRange;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_market', ctx, async () => {
      const venue = await this.venueFor('prediction_market', input.venue);
      return {
        shown:
          "The user sees this market and its odds' history as a chart. Don't list prices from it: say what matters in a line or two.",
        ...(await this.predictions.marketDetail(
          venue,
          input.marketId,
          input.outcome,
          input.range ?? '1w',
        )),
      };
    });
  }

  @AgentFunction({
    name: 'prediction_paper_buy',
    description: `A paper bet: no money moves. Buys an outcome with pretend dollars at what the venue's real order book would fill now (walking its asks), and keeps it until the user sells it or the market is decided: a winning share pays $1, a losing one $0. makbots settles it in code and you post the result here. Only when the user asks for this bet (the market, the outcome and the amount), or a playbook of theirs asks you to decide one: never on your own otherwise. ${MIN_BET_USD} to ${MAX_BET_USD} USD. A second bet on the same outcome adds to the position.`,
    inputSchema: objectSchema<{
      venue?: string;
      marketId: string;
      outcome: string;
      amountUsd: number;
    }>(
      {
        venue: VENUE,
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
    input: {
      venue?: string;
      marketId: string;
      outcome: string;
      amountUsd: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_paper_buy', ctx, async () => {
      const reply = currentReply();
      await this.playbookCheck(true, input.amountUsd);
      const venue = await this.venueFor('prediction_paper_buy', input.venue);
      const bought = await this.predictions.paperBuy(reply, {
        ...input,
        venue,
      });
      return {
        paper: true,
        ...bought,
        bet: Predictions.fillWords(bought.position.outcome, bought.fill),
        note: bought.fill.partial
          ? 'The book ran out before the whole amount filled: say how much did.'
          : 'Filled on paper at the real order book. Say what was bought in a line.',
      };
    });
  }

  @AgentFunction({
    name: 'prediction_paper_sell',
    description:
      "Sells a whole open paper position at what buyers pay now (walking the real book's bids), closing it with its result. Only when the user asks. The position's id is in prediction_positions.",
    inputSchema: objectSchema<{ positionId: string }>(
      {
        positionId: {
          type: 'string',
          description: 'The position id, from prediction_positions',
          maxLength: 36,
        },
      },
      ['positionId'],
    ),
  })
  paperSell(input: { positionId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('prediction_paper_sell', ctx, async () => {
      const reply = currentReply();
      await this.positionVenue('prediction_paper_sell', input.positionId);
      return {
        paper: true,
        ...(await this.predictions.paperSell(reply.userId, input.positionId)),
      };
    });
  }

  @AgentFunction({
    name: 'prediction_positions',
    description:
      "This agent's prediction market positions on every venue it can use, paper and live (each says which, and its venue): open ones with what they're worth at today's price and the result so far, then the latest closed (sold or decided) with their result.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  positions(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('prediction_positions', ctx, async () => {
      const reply = currentReply();
      const venues = await this.venuesFor('prediction_positions');
      await this.settler.beforeRead(reply.userId);
      const { open, closed } = await this.predictions.positions(
        reply.userId,
        reply.agentId,
      );
      const mine = (p: { venue: string }) => venues.includes(p.venue);
      return {
        ...this.venueOf(venues),
        open: open.filter(mine),
        closed: closed.filter(mine),
      };
    });
  }

  @AgentFunction({
    name: 'prediction_account',
    description:
      "The user's live account on a venue: whether it's connected and set up, what bets are paid from there, and this agent's betting rules on it. Read it before a live bet, or when the user asks what they have there.",
    inputSchema: objectSchema<{ venue?: string }>({ venue: VENUE }, []),
  })
  account(input: { venue?: string }, ctx: AgentFunctionContext) {
    return this.runner.run('prediction_account', ctx, async () => {
      const reply = currentReply();
      const key = await this.venueFor('prediction_account', input.venue);
      const { venue, live } = this.venues.live(key);
      const [account, rules] = await Promise.all([
        live.view(reply.userId),
        this.live.rules(reply.userId, reply.agentId, key),
      ]);
      return {
        venue: venue.key,
        venueName: venue.name,
        account,
        rules:
          rules ??
          `None set yet: prediction_set_rules (venue "${key}") before any live bet.`,
      };
    });
  }

  @AgentFunction({
    name: 'prediction_bet',
    description:
      'A live bet with the user\'s real money, from their own account on the venue: buys an outcome at market, at most 2 cents a share above the book\'s price now. A winning share pays $1 when the market is decided, a losing one $0; makbots redeems winnings and you post the result here. It must fit the betting rules the user set for this agent on that venue (a bet, a day, all open bets); a refusal says which rule, so change the ask or tell the user, never work around it. On autopilot (the rules\' autonomy) it\'s placed at once and answers with the fill; when the user chose "ask", they see a card to approve and it answers "pending". Only bets the user asked for, or that their stated plan calls for: never on your own hunch. Read the market first (prediction_market). For practice without money, prediction_paper_buy.',
    inputSchema: objectSchema<{
      venue?: string;
      marketId: string;
      outcome: string;
      amountUsd: number;
    }>(
      {
        venue: VENUE,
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
    input: {
      venue?: string;
      marketId: string;
      outcome: string;
      amountUsd: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_bet', ctx, async () => {
      const reply = currentReply();
      await this.playbookCheck(false, input.amountUsd);
      const venue = await this.venueFor('prediction_bet', input.venue);
      const ask = { ...input, venue };
      const review = await this.live.reviewBet(
        reply.userId,
        reply.agentId,
        ask,
      );
      const rules = await this.live.rules(reply.userId, reply.agentId, venue);
      if (rules?.autonomy !== 'ask')
        return {
          paper: false,
          autopilot:
            'Placed on autopilot, within the rules: tell the user what filled.',
          ...(await this.live.bet(reply, review.input)),
        };
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'prediction_bet',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'prediction_sell',
    description:
      "Sells a whole open live position at market (at most 2 cents a share below the best bids now), closing it with its result; if buyers want only part, what's left stays open. No approval: it only takes risk off. When the user asks, or their stated plan calls for it. The position's id is in prediction_positions. Paper positions: prediction_paper_sell.",
    inputSchema: objectSchema<{ positionId: string }>(
      {
        positionId: {
          type: 'string',
          description: 'The live position id, from prediction_positions',
          maxLength: 36,
        },
      },
      ['positionId'],
    ),
  })
  sell(input: { positionId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('prediction_sell', ctx, async () => {
      const reply = currentReply();
      await this.positionVenue('prediction_sell', input.positionId);
      return {
        paper: false,
        ...(await this.live.sell(reply.userId, input.positionId)),
      };
    });
  }

  @AgentFunction({
    name: 'prediction_set_rules',
    description: `Shows the user a form card for this agent's betting rules on a venue (replacing any): the most one bet, a day of bets (UTC) and all open bets together may cost, in USD, and whether bets within them go through on their own ("autopilot") or each waits for approval ("ask"). Give only what the user has said; leave out the rest, never fill in your own numbers: they complete every field on the card and save it. Don't ask for the rules in text first: this card is how they set them. It answers "pending"; once saved, live bets on that venue are checked against them in code. Up to $${RULES_CEILING_USD.toLocaleString('en-US')} each.`,
    inputSchema: objectSchema<{
      venue?: string;
      maxBetUsd?: number;
      maxDailyUsd?: number;
      maxOpenUsd?: number;
      autonomy?: string;
    }>(
      {
        venue: VENUE,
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
      venue?: string;
      maxBetUsd?: number;
      maxDailyUsd?: number;
      maxOpenUsd?: number;
      autonomy?: string;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_set_rules', ctx, async () => {
      const reply = currentReply();
      const { venue: _venue, ...asked } = input;
      const key = await this.venueFor('prediction_set_rules', input.venue);
      const { venue } = this.venues.live(key);
      const before = await this.live.rules(reply.userId, reply.agentId, key);
      // The card starts from what's set, with what the user said on top.
      const draft = { ...before, ...asked };
      const missing = ['maxBetUsd', 'maxDailyUsd', 'maxOpenUsd'].filter(
        (k) => draft[k as keyof typeof draft] === undefined,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'prediction_set_rules',
        input: {
          venue: key,
          predictionRules: { autonomy: 'autopilot', ...draft },
          ...(missing.length && { missing }),
        },
        title: `Betting rules on ${venue.name}`,
        detail: missing.length
          ? 'The user completes the rules on the card.'
          : this.live.reviewRules(key, draft).detail,
      });
    });
  }

  @AgentFunction({
    name: 'prediction_deposit',
    description:
      "Asks the user to approve adding USDC to their account on a venue from their Privy wallet (Polymarket: through its bridge, from base, arbitrum, polygon or optimism; Base unless the user names one, or the first that holds enough). They see a card; once approved it's sent.",
    inputSchema: objectSchema<{
      venue?: string;
      amount: string;
      from?: string;
    }>(
      {
        venue: VENUE,
        amount: {
          type: 'string',
          description: 'How much USDC, as a plain number, e.g. "50"',
          maxLength: 20,
        },
        from: {
          type: 'string',
          description:
            'The network the USDC is on, if the user named one. Leave out to use Base (or wherever there is enough).',
          maxLength: 20,
        },
      },
      ['amount'],
    ),
  })
  deposit(
    input: { venue?: string; amount: string; from?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('prediction_deposit', ctx, async () => {
      const reply = currentReply();
      const key = await this.venueFor('prediction_deposit', input.venue);
      const { venue, live } = this.venues.live(key);
      if (!live.deposits)
        throw new ToolInputError(
          `Adding funds to ${venue.name} from the wallet isn't available: the user adds them on ${venue.name}.`,
        );
      const review = await live.deposits.review(
        reply.userId,
        reply.agentId,
        input.amount,
        input.from,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'prediction_deposit',
        input: { venue: key, ...review.input },
        title: review.title,
        detail: review.detail,
      });
    });
  }

  // ─── Venues ──────────────────────────────────────────────────────────

  /** The venues the agent may use this tool on (its grant for each includes it); one if named. */
  private async venuesFor(tool: string, named?: string): Promise<string[]> {
    const reply = currentReply();
    const allowed = await this.grants.integrationsAllowing(
      reply.userId,
      reply.agentId,
      tool,
      this.venues.keys(),
    );
    if (!named) {
      if (!allowed.length) {
        const first = this.venues.get(this.venues.keys()[0]);
        throw new NeedsAccessError(
          first.key,
          `For what you asked on ${first.name}.`,
          {
            tool,
          },
        );
      }
      return allowed;
    }
    const venue = this.venues.get(named);
    if (!allowed.includes(venue.key)) {
      // A venue without live bets has no permission for them to ask for.
      if (!venue.live && MONEY_TOOLS.includes(tool))
        throw new ToolInputError(
          `${venue.name} doesn't take live bets through makbots yet: practice bets work there.`,
        );
      throw new NeedsAccessError(
        venue.key,
        `For what you asked on ${venue.name}.`,
        {
          tool,
        },
      );
    }
    return [venue.key];
  }

  /** The one venue for a tool: the one named, or the only one the agent may use it on. */
  private async venueFor(tool: string, named?: string): Promise<string> {
    const venues = await this.venuesFor(tool, named);
    if (venues.length > 1)
      throw new ToolInputError(
        `Say which venue: ${venues.join(' or ')} (the venue prediction_search gave the market).`,
      );
    return venues[0];
  }

  /** A position's venue, which the agent must be allowed to use the tool on. */
  private async positionVenue(tool: string, positionId: string) {
    const { open, closed } = await this.predictions.positions(
      currentReply().userId,
    );
    const position = [...open, ...closed].find((p) => p.id === positionId);
    if (position) await this.venuesFor(tool, position.venue);
  }

  /** Runs a search on each venue: one venue's failure is reported, not the whole answer. */
  private async eachVenue(
    venues: string[],
    query: string | undefined,
    find: (venue: string) => Promise<VenueEvent[]>,
  ) {
    const results = await Promise.all(
      venues.map((v) =>
        find(v).then(
          (events) => ({ venue: v, events, error: null }),
          (error: unknown) => ({
            venue: v,
            events: [] as VenueEvent[],
            error: error instanceof Error ? error.message : String(error),
          }),
        ),
      ),
    );
    const failed = results.filter((r) => r.error);
    if (failed.length === results.length)
      throw new ToolInputError(failed.map((r) => r.error).join(' '));
    return {
      events: results.flatMap((r) => r.events),
      ...(failed.length && {
        unavailable: failed.map(
          (r) => `${this.venues.get(r.venue).name}: ${r.error}`,
        ),
      }),
      ...(query === undefined &&
        venues.length > 1 && {
          note: 'Each venue lists its own most traded, by its own measure.',
        }),
    };
  }

  /** The venue's key and name when there's one (the cards show its name), else the venues. */
  private venueOf(venues: string[]) {
    return venues.length === 1
      ? {
          venue: venues[0],
          venueName: this.venues.get(venues[0]).name,
        }
      : { venues };
  }
}

const clampLimit = (limit?: number) =>
  Math.min(Math.max(Math.floor(limit ?? 5), 1), MAX_EVENTS);
