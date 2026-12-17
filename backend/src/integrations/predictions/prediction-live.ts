import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { ToolInputError } from '../integration-tools.js';
import {
  betResult,
  buyFill,
  chance,
  dollars,
  outcomeNamed,
  payoutOf,
  resultWords,
  sellFill,
  type Market,
} from './prediction-markets.js';
import {
  checkBet,
  checkRules,
  rulesInWords,
  rulesOf,
} from './prediction-rules.js';
import {
  nextSettle,
  PredictionSettleQueue,
} from './prediction-settle-queue.js';
import type { LiveAccount, PredictionVenue } from './prediction-venue.js';
import { PredictionVenues } from './prediction-venues.js';
import { Predictions, round, type BetFor } from './predictions.service.js';

/** How far past the book's price a market order may fill: 2 cents a share. */
/** Words starting a sentence. */
const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const SLIPPAGE = 0.02;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const startOfDayUtc = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** A live bet as asked for: the venue, the market, the outcome and the amount. */
export interface BetAsk {
  venue: string;
  marketId: string;
  outcome: string;
  amountUsd: number;
}

/** What's stored to approve a live bet: the order, and its card (`bet`). */
export interface BetApproval extends BetAsk {
  bet: {
    venue: string;
    venueName: string;
    question: string;
    outcome: string;
    link: string;
    amountUsd: number;
    /** The chance it's bought at (average), and about how many shares. */
    price: number;
    shares: number;
    /** What it pays if the outcome wins. */
    payout: number;
    /** The most a share may cost. */
    maxPrice: number;
    balanceUsd: number;
    rules: string[];
    endDate: string | null;
  };
}

/**
 * Live bets on any venue that has them, from the user's own account there:
 * checked against the rules the user set for the agent on that venue, in
 * code, when asked for and again when placed. Each live bet is a position
 * of its own (so a day's spend and what's open add up exactly). Decided
 * markets are redeemed and announced. The venue (its LiveVenue) signs in,
 * places the orders and redeems; the rest is here.
 */
@Injectable()
export class PredictionLive {
  private readonly logger = new Logger(PredictionLive.name);
  /** One bet at a time per user, so two can't both fit the same room in the rules. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly venues: PredictionVenues,
    private readonly predictions: Predictions,
    private readonly orders: TradeOrdersService,
    private readonly queue: PredictionSettleQueue,
    private readonly grants: GrantsService,
  ) {}

  // ─── Rules ───────────────────────────────────────────────────────────

  async rules(userId: string, agentId: string, venue: string) {
    const row = await this.prisma.predictionRules.findUnique({
      where: { userId_agentId_venue: { userId, agentId, venue } },
    });
    return row ? rulesOf(row) : null;
  }

  /** The agents with access to the venue, and each one's rules (null: not set, so it can't bet real money). */
  async allRules(userId: string, venue: string) {
    this.venues.get(venue);
    const grants = (await this.grants.list(userId)).filter(
      (g) => g.integration === venue,
    );
    const rows = await this.prisma.predictionRules.findMany({
      where: { userId, venue, agentId: { in: grants.map((g) => g.agentId) } },
    });
    return grants.map((g) => {
      const row = rows.find((r) => r.agentId === g.agentId);
      return {
        agentId: g.agentId,
        canBet: g.permissions.includes('trade'),
        rules: row ? rulesOf(row) : null,
      };
    });
  }

  /** Removes an agent's rules: it can't bet real money there until they're set again. */
  async clearRules(userId: string, agentId: string, venue: string) {
    await this.prisma.predictionRules.deleteMany({
      where: { userId, agentId, venue },
    });
    return { rules: null };
  }

  async setRules(
    userId: string,
    agentId: string,
    venue: string,
    input: unknown,
  ) {
    this.venues.get(venue);
    const { rules, problems } = checkRules(input);
    if (!rules) throw new ToolInputError(problems.join(' '));
    const data = {
      maxBetUsd: String(rules.maxBetUsd),
      maxDailyUsd: String(rules.maxDailyUsd),
      maxOpenUsd: String(rules.maxOpenUsd),
      autonomy: rules.autonomy,
      paused: rules.paused,
    };
    await this.prisma.predictionRules.upsert({
      where: { userId_agentId_venue: { userId, agentId, venue } },
      create: { userId, agentId, venue, ...data },
      update: data,
    });
    return rules;
  }

  /** Pauses or resumes an agent's bets on a venue (selling always works). */
  async pause(userId: string, agentId: string, venue: string, paused: boolean) {
    const { count } = await this.prisma.predictionRules.updateMany({
      where: { userId, agentId, venue },
      data: { paused },
    });
    if (!count) throw new NotFoundException('No rules for that agent');
    return { paused };
  }

  /** The rules as an agent proposes them, checked: for the card the user saves. */
  reviewRules(venue: string, input: unknown) {
    const { name } = this.venues.get(venue);
    const { rules, problems } = checkRules(input);
    if (!rules) throw new ToolInputError(problems.join(' '));
    return {
      input: { venue, predictionRules: rules },
      title: `Betting rules on ${name}`,
      detail: rulesInWords(rules).join('\n'),
    };
  }

  // ─── Bets ────────────────────────────────────────────────────────────

  /**
   * A live bet checked against everything (the account, the market, the
   * book, the rules, the balance): the card to approve, or every reason it
   * can't go, in words.
   */
  async reviewBet(
    userId: string,
    agentId: string,
    input: BetAsk,
  ): Promise<{ input: BetApproval; title: string; detail: string }> {
    const { venue, live } = this.venues.live(input.venue);
    const amount = round(Number(input.amountUsd), 2);
    if (!(amount >= live.minBetUsd))
      throw new ToolInputError(
        `A live bet on ${venue.name} is at least ${dollars(live.minBetUsd)}.`,
      );
    const rules = await this.rules(userId, agentId, venue.key);
    const account = await live.open(userId);
    const { market, outcome, fill } = await this.quote(venue, input, amount);
    const problems = checkBet(rules, {
      costUsd: amount,
      ...(await this.spent(userId, agentId, venue.key)),
    });
    const balance = await account.balanceUsd();
    if (balance < amount)
      problems.push(
        `${upper(live.fundsWords)} holds ${dollars(balance)} of ${live.fundsSymbol}, less than ${dollars(amount)}: ${live.fundHint}`,
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} No bet was placed.`);
    const maxPrice = round(Math.min(0.99, fill.worstPrice + SLIPPAGE), 2);
    const approval: BetApproval = {
      venue: venue.key,
      marketId: market.id,
      outcome: outcome.name,
      amountUsd: amount,
      bet: {
        venue: venue.key,
        venueName: venue.name,
        question: market.question,
        outcome: outcome.name,
        link: venue.marketLink(market),
        amountUsd: amount,
        price: round(fill.avgPrice, 4),
        shares: round(fill.shares, 2),
        payout: round(fill.shares, 2),
        maxPrice,
        balanceUsd: round(balance, 2),
        rules: rules ? rulesInWords(rules) : [],
        endDate: market.endDate,
      },
    };
    return {
      input: approval,
      title: `Bet ${dollars(amount)} on ${outcome.name}: ${market.question}`,
      detail: [
        `About ${round(fill.shares, 2)} shares at ${chance(fill.avgPrice)} (at most ${chance(maxPrice)} a share)`,
        `Pays about ${dollars(fill.shares)} if ${outcome.name} wins, nothing if not`,
        `From ${live.fundsWords} (${dollars(balance)} of ${live.fundsSymbol})`,
      ].join('\n'),
    };
  }

  /** Places a live bet (approved, or on autopilot), checked again first: the fill, as a position. */
  bet(reply: BetFor, approved: BetAsk) {
    return this.locked(reply.userId, async () => {
      const review = await this.reviewBet(
        reply.userId,
        reply.agentId,
        approved,
      );
      const { bet } = review.input;
      const { venue, live } = this.venues.live(approved.venue);
      const { market, outcome } = await this.quote(
        venue,
        approved,
        bet.amountUsd,
      );
      const account = await live.open(reply.userId);
      const filled = await account.buy({
        market,
        outcome,
        usd: bet.amountUsd,
        maxPrice: bet.maxPrice,
      });
      if (!filled.shares)
        throw new ToolInputError(
          `Nothing filled: the price moved past ${chance(bet.maxPrice)} a share. No money moved; ask again for the price now.`,
        );
      const position = await this.prisma.predictionPosition.create({
        data: {
          organisationId: reply.organisationId,
          userId: reply.userId,
          agentId: reply.agentId,
          conversationId: reply.conversationId ?? null,
          venue: venue.key,
          marketId: market.id,
          question: market.question,
          slug: market.slug,
          outcome: outcome.name,
          tokenId: outcome.assetId,
          paper: false,
          shares: String(round(filled.shares, 6)),
          costUsd: String(round(filled.usd, 6)),
          avgPrice: String(round(filled.usd / filled.shares, 6)),
          endDate: market.endDate ? new Date(market.endDate) : null,
        },
      });
      await this.queue.plan({ userId: reply.userId, at: nextSettle() });
      const avgPrice = filled.usd / filled.shares;
      return {
        venue: venue.key,
        venueName: venue.name,
        live: `Bet placed on ${venue.name}: ${Predictions.fillWords(outcome.name, { ...filled, avgPrice })}.`,
        position: this.predictions.view(position, outcome.price),
        fill: {
          shares: round(filled.shares, 4),
          avgPrice: round(avgPrice, 4),
          usd: round(filled.usd, 2),
          partial: filled.usd < bet.amountUsd - 0.01,
        },
        addedTo: false,
      };
    });
  }

  /** Sells a whole live position at market (no approval: it only takes risk off). */
  async sell(userId: string, positionId: string) {
    if (!UUID.test(positionId))
      throw new ToolInputError(
        'A position id is a UUID, as prediction_positions gives it.',
      );
    const position = await this.prisma.predictionPosition.findFirst({
      where: { id: positionId, userId, paper: false },
    });
    if (!position) throw new NotFoundException('No such live position');
    if (position.status !== 'open')
      throw new ToolInputError('That position is already closed.');
    const { venue, live } = this.venues.live(position.venue);
    const account = await live.open(userId);
    const shares = Number(position.shares);
    const quote = sellFill((await venue.book(position)).bids, shares);
    if (!quote.shares)
      throw new ToolInputError(
        'Nobody is buying this outcome right now (no bids), so it would not sell. Hold it to the outcome, or try later.',
      );
    // Orders are in steps of shares: less than a step is dust, left as it is.
    const step = live.shareStep;
    const selling = round(Math.floor(shares / step) * step, 6);
    if (selling <= 0)
      throw new ToolInputError(
        `Less than ${step} of a share: too little to sell.`,
      );
    const sold = await account.sell({
      marketId: position.marketId,
      tokenId: position.tokenId,
      shares: selling,
      minPrice: round(Math.max(0.01, quote.worstPrice - SLIPPAGE), 2),
    });
    if (!sold.shares)
      throw new ToolInputError(
        'Nothing sold: the bids moved away. The position is still open.',
      );
    if (sold.shares < selling - 1e-6) {
      // Part sold: what's left stays open, at the same average price.
      const left = shares - sold.shares;
      const avg = Number(position.avgPrice);
      const updated = await this.prisma.predictionPosition.update({
        where: { id: position.id },
        data: {
          shares: String(round(left, 6)),
          costUsd: String(round(left * avg, 6)),
        },
      });
      return {
        venue: venue.key,
        venueName: venue.name,
        sold: `Sold ${round(sold.shares, 2)} of ${round(shares, 2)} shares for ${dollars(sold.usd)}; ${round(left, 2)} are still open (not enough bids for all).`,
        position: this.predictions.view(updated, null),
      };
    }
    const closed = await this.predictions.close(position, {
      status: 'sold',
      exitPrice: sold.usd / sold.shares,
      proceeds: sold.usd,
    });
    return {
      venue: venue.key,
      venueName: venue.name,
      position: this.predictions.view(closed, null),
    };
  }

  /**
   * Settles the user's open live positions whose market is decided, on
   * every venue: redeems the winning shares, closes each and announces it.
   * How many are still open.
   */
  async settle(userId: string): Promise<number> {
    const open = await this.prisma.predictionPosition.findMany({
      where: {
        userId,
        venue: { in: this.venues.keys() },
        status: 'open',
        paper: false,
      },
    });
    if (!open.length) return 0;
    const markets = new Map<string, Market | null>();
    const redeemed = new Set<string>();
    const accounts = new Map<string, Promise<LiveAccount>>();
    let left = 0;
    for (const position of open) {
      const venue = this.venues.get(position.venue);
      const key = `${venue.key}:${position.marketId}`;
      if (!markets.has(key))
        markets.set(
          key,
          await venue.market(position.marketId).catch(() => null),
        );
      const market = markets.get(key);
      const pay = market ? payoutOf(market, position.outcome) : null;
      if (!market || pay === null || !venue.live) {
        left++;
        continue;
      }
      const result = betResult(pay);
      if (pay > 0 && !redeemed.has(key)) {
        // Once per market: it redeems every paying share the account holds (a split's too).
        if (!accounts.has(venue.key))
          accounts.set(venue.key, venue.live.open(userId));
        const done = await accounts
          .get(venue.key)!
          .then((a) => a.redeem(market))
          .then(
            () => true,
            (error: unknown) => {
              this.logger.warn(
                `Redeeming ${venue.name} market ${market.id} for ${userId}: ${String(error)}`,
              );
              return false;
            },
          );
        if (!done) {
          left++;
          continue;
        }
        redeemed.add(key);
      }
      const shares = Number(position.shares);
      const cost = dollars(Number(position.costUsd));
      const closed = await this.predictions
        .close(position, {
          status: 'resolved',
          exitPrice: pay,
          proceeds: shares * pay,
        })
        .catch(() => null);
      if (!closed) continue;
      const pnl = Number(closed.pnlUsd);
      await this.orders.announce(
        position,
        `🎯 ${venue.name}: "${position.question}" was decided ${resultWords(market)}. Your ${position.outcome} bet ${result === 'lost' ? `lost: ${cost}` : `${result === 'won' ? 'won' : `was paid ${Math.round(pay * 100)}¢ a share`}: ${dollars(shares * pay)} of ${venue.live.fundsSymbol} is back in ${venue.live.fundsWords} for ${cost} bet`} (${pnl >= 0 ? '+' : ''}${dollars(pnl)}).`,
        { predictionPositionId: position.id },
      );
    }
    return left;
  }

  // ─── Inside ──────────────────────────────────────────────────────────

  /** The market, the outcome and what the amount would buy from the book now. */
  private async quote(
    venue: PredictionVenue,
    input: { marketId: string; outcome: string },
    amount: number,
  ) {
    const market = await venue.market(input.marketId);
    if (!market.acceptingOrders)
      throw new ToolInputError(
        'This market has stopped trading: it is decided or about to be.',
      );
    const outcome = outcomeNamed(market, input.outcome);
    if (!outcome?.assetId)
      throw new ToolInputError(
        `This market's outcomes are ${market.outcomes.map((o) => o.name).join(', ')}.`,
      );
    const book = await venue.book({
      marketId: market.id,
      outcome: outcome.name,
      tokenId: outcome.tokenId,
    });
    const fill = buyFill(book.asks, amount);
    if (!fill.shares)
      throw new ToolInputError(
        'Nobody is selling this outcome right now (the order book is empty), so a bet would not fill.',
      );
    if (fill.partial)
      throw new ToolInputError(
        `The order book has only about ${dollars(fill.usd)} for sale on ${outcome.name} right now: bet that or less.`,
      );
    if (market.minShares && fill.shares < market.minShares)
      throw new ToolInputError(
        `${venue.name}'s smallest order here is ${market.minShares} shares (about ${dollars(market.minShares * fill.avgPrice)}): bet more.`,
      );
    return { market, outcome, fill };
  }

  /** What the agent's live bets on the venue cost today (UTC), and what its open ones cost. */
  private async spent(userId: string, agentId: string, venue: string) {
    const where = { userId, agentId, venue, paper: false };
    const [today, open] = await Promise.all([
      this.prisma.predictionPosition.findMany({
        where: { ...where, createdAt: { gte: startOfDayUtc() } },
        select: { costUsd: true },
      }),
      this.prisma.predictionPosition.findMany({
        where: { ...where, status: 'open' },
        select: { costUsd: true },
      }),
    ]);
    const sum = (rows: { costUsd: string }[]) =>
      rows.reduce((total, r) => total + Number(r.costUsd), 0);
    return {
      spentTodayUsd: round(sum(today), 2),
      openUsd: round(sum(open), 2),
    };
  }

  private locked<T>(userId: string, run: () => Promise<T>): Promise<T> {
    const before = this.locks.get(userId) ?? Promise.resolve();
    const next = before.catch(() => undefined).then(run);
    this.locks.set(userId, next);
    const done = () => {
      if (this.locks.get(userId) === next) this.locks.delete(userId);
    };
    // Its own refusal reaches the caller; here it only frees the lock.
    next.then(done, done);
    return next;
  }
}
