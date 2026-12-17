import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PredictionPosition } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import { ToolInputError } from '../integration-tools.js';
import {
  betResult,
  buyFill,
  chance,
  dollars,
  opportunitiesOf,
  outcomeNamed,
  payoutOf,
  resultWords,
  sellFill,
  type Event,
  type Market,
} from './prediction-markets.js';
import {
  nextSettle,
  PredictionSettleQueue,
} from './prediction-settle-queue.js';
import type {
  HistoryRange,
  PredictionCategory,
  PredictionVenue,
} from './prediction-venue.js';
import { PredictionVenues } from './prediction-venues.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The smallest and largest paper bet, in USD. */
export const MIN_BET_USD = 1;
export const MAX_BET_USD = 10_000;

export const round = (n: number, decimals: number) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;

/** Who a bet is for: the agent, its user, and the chat its results go to. */
export interface BetFor {
  organisationId: string;
  userId: string;
  agentId: string;
  conversationId?: string | null;
}

/** An event as agents and the cards see it: its venue and a link to it there. */
export type VenueEvent = Event & {
  venue: string;
  venueName: string;
  url: string;
};

/** A position as agents and the app see it, with its value now. */
export interface PositionView {
  id: string;
  venue: string;
  venueName: string;
  /** The agent it's for: who placed it, or whose card it was placed from. */
  agentId: string;
  marketId: string;
  question: string;
  url: string;
  outcome: string;
  paper: boolean;
  shares: number;
  avgPrice: number;
  costUsd: number;
  status: string;
  endDate: string | null;
  /** Open: the outcome's price now and what the shares are worth at it. */
  price: number | null;
  valueUsd: number | null;
  /** Open: at today's price; closed: the result. */
  pnlUsd: number | null;
  exitPrice: number | null;
  proceedsUsd: number | null;
  createdAt: string;
  closedAt: string | null;
}

/**
 * Prediction markets on any venue, read-only and on paper: events and
 * their odds, an outcome's price history, and paper bets filled through the
 * venue's real order book (no money moves), settled when the market is
 * decided. Each paper result is announced in the agent's chat in words
 * written here. Live bets: prediction-live.ts.
 */
@Injectable()
export class Predictions {
  private readonly logger = new Logger(Predictions.name);

  constructor(
    private readonly venues: PredictionVenues,
    private readonly prisma: PrismaService,
    private readonly orders: TradeOrdersService,
    private readonly queue: PredictionSettleQueue,
  ) {}

  /** Open events about a topic, or the most traded now (in a category, if given). */
  async search(
    venueKey: string,
    query: string | undefined,
    limit: number,
    category?: PredictionCategory,
  ): Promise<VenueEvent[]> {
    const venue = this.venues.get(venueKey);
    const events = query?.trim()
      ? await venue.search(query.trim(), limit)
      : await venue.trending(limit, this.categoryOn(venue, category));
    return events
      .filter((e) => e.markets.length)
      .slice(0, limit)
      .map((e) => this.onVenue(venue, e));
  }

  /** Open events worth a look now, with why (opportunitiesOf), from the most traded (in a category, or about a topic, if given). */
  async opportunities(
    venueKey: string,
    limit: number,
    category?: PredictionCategory,
    query?: string,
  ): Promise<VenueEvent[]> {
    const venue = this.venues.get(venueKey);
    const events = (
      query?.trim()
        ? await venue.search(query.trim(), 30)
        : await venue.trending(40, this.categoryOn(venue, category))
    ).filter((e) => e.markets.length);
    return opportunitiesOf(events, limit).map((e) => ({
      ...this.onVenue(venue, e),
      why: e.why,
    }));
  }

  market(venueKey: string, id: string): Promise<Market> {
    return this.venues.get(venueKey).market(id);
  }

  /** A market with an outcome's price history and the book's best prices now. */
  async marketDetail(
    venueKey: string,
    id: string,
    outcome: string | undefined,
    range: HistoryRange,
  ) {
    const venue = this.venues.get(venueKey);
    const market = await venue.market(id);
    const held = outcome
      ? outcomeNamed(market, outcome)
      : (market.outcomes[0] ?? null);
    if (!held)
      throw new ToolInputError(
        `This market's outcomes are ${market.outcomes.map((o) => o.name).join(', ')}.`,
      );
    const ref = {
      marketId: market.id,
      outcome: held.name,
      tokenId: held.tokenId,
    };
    const [history, book] = await Promise.all([
      held.tokenId ? venue.history(ref, range) : [],
      held.tokenId && !market.closed ? venue.book(ref) : { bids: [], asks: [] },
    ]);
    const best = (levels: { price: string }[], pick: 'min' | 'max') =>
      levels.length ? Math[pick](...levels.map((l) => Number(l.price))) : null;
    return {
      venue: venue.key,
      venueName: venue.name,
      url: venue.marketLink(market),
      market,
      outcome: held.name,
      range,
      history,
      bestBid: best(book.bids, 'max'),
      bestAsk: best(book.asks, 'min'),
    };
  }

  /**
   * A paper bet: `amountUsd` on an outcome, filled through the order
   * book's asks as a market order would. Adds to an open paper position on
   * the same outcome.
   */
  async paperBuy(
    reply: BetFor,
    input: {
      venue: string;
      marketId: string;
      outcome: string;
      amountUsd: number;
    },
  ) {
    const venue = this.venues.get(input.venue);
    const amount = Number(input.amountUsd);
    if (!(amount >= MIN_BET_USD && amount <= MAX_BET_USD))
      throw new ToolInputError(
        `A paper bet is ${dollars(MIN_BET_USD)} to ${dollars(MAX_BET_USD)}.`,
      );
    const market = await venue.market(input.marketId);
    if (market.closed)
      throw new ToolInputError(
        'This market has stopped trading: it is decided or about to be.',
      );
    const outcome = outcomeNamed(market, input.outcome);
    if (!outcome?.tokenId)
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

    const existing = await this.prisma.predictionPosition.findFirst({
      where: {
        userId: reply.userId,
        agentId: reply.agentId,
        venue: venue.key,
        tokenId: outcome.tokenId,
        paper: true,
        status: 'open',
      },
    });
    const shares = fill.shares + Number(existing?.shares ?? 0);
    const cost = fill.usd + Number(existing?.costUsd ?? 0);
    const data = {
      shares: String(round(shares, 6)),
      costUsd: String(round(cost, 6)),
      avgPrice: String(round(cost / shares, 6)),
    };
    const position = existing
      ? await this.prisma.predictionPosition.update({
          where: { id: existing.id },
          data,
        })
      : await this.prisma.predictionPosition.create({
          data: {
            ...data,
            organisationId: reply.organisationId,
            userId: reply.userId,
            agentId: reply.agentId,
            conversationId: reply.conversationId ?? null,
            venue: venue.key,
            marketId: market.id,
            question: market.question,
            slug: market.slug,
            outcome: outcome.name,
            tokenId: outcome.tokenId,
            paper: true,
            endDate: market.endDate ? new Date(market.endDate) : null,
          },
        });
    await this.queue.plan({ userId: reply.userId, at: nextSettle() });
    return {
      venue: venue.key,
      venueName: venue.name,
      position: this.view(position, outcome.price),
      fill: {
        shares: round(fill.shares, 4),
        avgPrice: round(fill.avgPrice, 4),
        usd: round(fill.usd, 2),
        partial: fill.partial,
      },
      addedTo: Boolean(existing),
    };
  }

  /** Sells a whole open paper position through the book's bids. */
  async paperSell(userId: string, positionId: string) {
    const position = await this.openPaper(userId, positionId);
    const venue = this.venues.get(position.venue);
    const fill = sellFill(
      (await venue.book(position)).bids,
      Number(position.shares),
    );
    if (!fill.shares || fill.partial)
      throw new ToolInputError(
        fill.shares
          ? `Buyers want only ${round(fill.shares, 2)} of the ${round(Number(position.shares), 2)} shares right now, so it can't all be sold at once. Wait for the book to fill, or hold to the outcome.`
          : 'Nobody is buying this outcome right now (no bids), so it would not sell. Hold it to the outcome, or try later.',
      );
    const closed = await this.close(position, {
      status: 'sold',
      exitPrice: fill.avgPrice,
      proceeds: fill.usd,
    });
    return {
      venue: venue.key,
      venueName: venue.name,
      position: this.view(closed, null),
    };
  }

  /** The user's positions on every venue, paper and live (an agent's, when given): open first, then the latest closed. */
  async positions(userId: string, agentId?: string) {
    const where = {
      userId,
      venue: { in: this.venues.keys() },
      ...(agentId ? { agentId } : {}),
    };
    const [open, closed] = await Promise.all([
      this.prisma.predictionPosition.findMany({
        where: { ...where, status: 'open' },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.predictionPosition.findMany({
        where: { ...where, status: { not: 'open' } },
        orderBy: { closedAt: 'desc' },
        take: 20,
      }),
    ]);
    const prices = await this.pricesOf(open);
    return {
      open: open.map((p) => this.view(p, prices.get(p.id) ?? null)),
      closed: closed.map((p) => this.view(p, null)),
    };
  }

  /**
   * Settles the user's open paper positions whose market is decided, on
   * every venue (paid what the venue paid a share: 1 on the winner and 0
   * on the rest, or each side's part of a split), announcing each.
   * Returns when to check again, or null with none left open.
   */
  async settle(userId: string): Promise<number | null> {
    const open = await this.prisma.predictionPosition.findMany({
      where: {
        userId,
        venue: { in: this.venues.keys() },
        status: 'open',
        paper: true,
      },
    });
    const markets = new Map<string, Market | null>();
    let left = 0;
    for (const position of open) {
      const key = `${position.venue}:${position.marketId}`;
      if (!markets.has(key))
        markets.set(
          key,
          await this.venues
            .get(position.venue)
            .market(position.marketId)
            .catch((error: unknown) => {
              this.logger.warn(
                `Couldn't read ${position.venue} market ${position.marketId}: ${String(error)}`,
              );
              return null;
            }),
        );
      const market = markets.get(key);
      const pay = market ? payoutOf(market, position.outcome) : null;
      if (!market || pay === null) {
        left++;
        continue;
      }
      const result = betResult(pay);
      const shares = Number(position.shares);
      const cost = dollars(Number(position.costUsd));
      const closed = await this.close(position, {
        status: 'resolved',
        exitPrice: pay,
        proceeds: shares * pay,
      }).catch(() => null);
      // Settled meanwhile (a sale, or another settle).
      if (!closed) continue;
      const pnl = Number(closed.pnlUsd);
      await this.orders.announce(
        position,
        `📝 Paper: "${position.question}" was decided ${resultWords(market)}. Your ${position.outcome} bet ${result === 'won' ? `won: paid ${dollars(shares)} for ${cost}` : result === 'lost' ? `lost: ${cost} lost` : `was paid ${Math.round(pay * 100)}¢ a share: ${dollars(shares * pay)} back for ${cost}`} (${pnl >= 0 ? '+' : ''}${dollars(pnl)}).`,
        { predictionPositionId: position.id },
      );
    }
    return left ? nextSettle() : null;
  }

  /** Closes a position, once: a second close (a settle racing a sale) changes nothing. */
  async close(
    position: PredictionPosition,
    exit: { status: 'sold' | 'resolved'; exitPrice: number; proceeds: number },
  ) {
    const pnl = exit.proceeds - Number(position.costUsd);
    const { count } = await this.prisma.predictionPosition.updateMany({
      where: { id: position.id, status: 'open' },
      data: {
        status: exit.status,
        exitPrice: String(round(exit.exitPrice, 6)),
        proceedsUsd: String(round(exit.proceeds, 6)),
        pnlUsd: String(round(pnl, 6)),
        closedAt: new Date(),
      },
    });
    if (!count) throw new ToolInputError('That position is already closed.');
    return this.prisma.predictionPosition.findUniqueOrThrow({
      where: { id: position.id },
    });
  }

  view(p: PredictionPosition, price: number | null): PositionView {
    const venue = this.venues.has(p.venue) ? this.venues.get(p.venue) : null;
    const shares = Number(p.shares);
    const cost = Number(p.costUsd);
    const value = price === null ? null : round(shares * price, 2);
    return {
      id: p.id,
      venue: p.venue,
      venueName: venue?.name ?? p.venue,
      agentId: p.agentId,
      marketId: p.marketId,
      question: p.question,
      url: venue?.marketLink({ id: p.marketId, slug: p.slug }) ?? '',
      outcome: p.outcome,
      paper: p.paper,
      shares: round(shares, 4),
      avgPrice: round(Number(p.avgPrice), 4),
      costUsd: round(cost, 2),
      status: p.status,
      endDate: p.endDate?.toISOString() ?? null,
      price,
      valueUsd: value,
      pnlUsd:
        p.status === 'open'
          ? value === null
            ? null
            : round(value - cost, 2)
          : round(Number(p.pnlUsd ?? 0), 2),
      exitPrice: p.exitPrice === null ? null : Number(p.exitPrice),
      proceedsUsd:
        p.proceedsUsd === null ? null : round(Number(p.proceedsUsd), 2),
      createdAt: p.createdAt.toISOString(),
      closedAt: p.closedAt?.toISOString() ?? null,
    };
  }

  /** A bet's words for the agent: what it bought, at what chance. */
  static fillWords(
    outcome: string,
    f: { usd: number; shares: number; avgPrice: number },
  ) {
    return `${dollars(f.usd)} on ${outcome}: ${round(f.shares, 2)} shares at ${chance(f.avgPrice)} each (pays ${dollars(f.shares)} if ${outcome} wins)`;
  }

  private onVenue(venue: PredictionVenue, e: Event): VenueEvent {
    return {
      ...e,
      venue: venue.key,
      venueName: venue.name,
      url: venue.eventLink(e),
    };
  }

  /** The category if the venue lists one like it; a refusal in words if not. */
  private categoryOn(venue: PredictionVenue, category?: PredictionCategory) {
    if (!category || venue.categories.includes(category)) return category;
    throw new ToolInputError(
      `${venue.name} has no ${category} category: it lists ${venue.categories.join(', ')}. Search by topic instead.`,
    );
  }

  private async openPaper(userId: string, id: string) {
    if (!UUID.test(id))
      throw new ToolInputError(
        'A position id is a UUID, as prediction_positions gives it.',
      );
    const position = await this.prisma.predictionPosition.findFirst({
      where: { id, userId, paper: true },
    });
    if (!position) throw new NotFoundException('No such paper position');
    if (position.status !== 'open')
      throw new ToolInputError('That position is already closed.');
    return position;
  }

  /** Each open position's outcome price now, from its market (one read per market). */
  private async pricesOf(positions: PredictionPosition[]) {
    const prices = new Map<string, number>();
    const keys = [...new Set(positions.map((p) => `${p.venue}:${p.marketId}`))];
    const markets = await Promise.all(
      keys.map((key) => {
        const [venue, ...id] = key.split(':');
        return this.venues
          .get(venue)
          .market(id.join(':'))
          .catch(() => null);
      }),
    );
    const byKey = new Map(keys.map((k, i) => [k, markets[i]]));
    for (const p of positions) {
      const price = byKey
        .get(`${p.venue}:${p.marketId}`)
        ?.outcomes.find((o) => o.tokenId === p.tokenId)?.price;
      if (price !== undefined) prices.set(p.id, price);
    }
    return prices;
  }
}
