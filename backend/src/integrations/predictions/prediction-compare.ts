import { Injectable } from '@nestjs/common';
import { ToolInputError } from '../integration-tools.js';
import { buyFill, dollars, type Market } from './prediction-markets.js';
import {
  groupEvents,
  isBinary,
  lookupOf,
  matchMarkets,
} from './prediction-match.js';
import type { PredictionCategory } from './prediction-venue.js';
import { PredictionVenues } from './prediction-venues.js';
import {
  MAX_BET_USD,
  MIN_BET_USD,
  Predictions,
  round,
  type VenueEvent,
} from './predictions.service.js';

/** Events read from each venue, to match among. */
const FOUND_PER_VENUE = 10;
/** Events only one venue listed, looked up on the others. */
const LOOKUPS = 8;
/** Bets compared in one event (a match: home, draw, away). */
const LINES_PER_EVENT = 6;
/** Order books read at once. */
const AT_ONCE = 8;
/** How much of a market's rules the agent gets with a quote. */
const RULES_CHARS = 300;

/** One venue's price for a side of a bet: what it shows, and what buying costs now (its best ask). */
export interface CompareQuote {
  venue: string;
  venueName: string;
  marketId: string;
  question: string;
  outcome: string;
  /** The chance the venue shows (0 to 1). */
  price: number;
  /** The cheapest a share sells for now, from the book; null when nobody's selling. */
  ask: number | null;
  url: string;
  /** How it's decided, in the venue's words (the start). */
  rules: string | null;
}

/** A side of a bet (Yes, No, a team) on every venue that has it, the cheapest marked. */
export interface CompareSide {
  name: string;
  quotes: CompareQuote[];
  /** The venue where buying it is cheapest now (by ask; venues nobody sells on aren't). */
  best: string | null;
  /** How far apart the venues' asks are (0.04 = 4 points); 0 unless two have sellers. */
  gap: number;
}

export interface CompareLine {
  label: string;
  sides: CompareSide[];
}

export interface Comparison {
  title: string;
  endDate: string | null;
  events: { venue: string; venueName: string; title: string; url: string }[];
  lines: CompareLine[];
}

/** A leg of a bet: one venue's market and outcome. */
export interface Leg {
  venue: string;
  marketId: string;
  outcome: string;
}

/** What `usd` buys on one venue, walked through its book now. */
export interface LegQuote extends Leg {
  venueName: string;
  question: string;
  shares: number;
  avgPrice: number;
  usd: number;
  /** The book ran out before the whole amount filled. */
  partial: boolean;
  /** Paid if it wins: a dollar a share. */
  payoutUsd: number;
  /** Why it can't be bought there now, if it can't. */
  error?: string;
}

/** Runs `fn` over items, at most `n` at a time. */
async function atMost<T, R>(
  items: T[],
  n: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const sideNames = (m: Market) => m.outcomes.map((o) => o.name);

/**
 * The same bets across prediction venues: events found on each, matched
 * in code (prediction-match.ts), lined up with what each venue charges
 * now; and a bet's best price, walked through each venue's book for the
 * amount.
 */
@Injectable()
export class PredictionCompare {
  constructor(
    private readonly venues: PredictionVenues,
    private readonly predictions: Predictions,
  ) {}

  /**
   * Events about a topic (or the most traded in a category) on each
   * venue, grouped where they're the same, each shared bet with every
   * venue's price. Also what only one venue has, and venues that failed.
   */
  async compare(
    venueKeys: string[],
    query: string | undefined,
    category: PredictionCategory | undefined,
    limit: number,
  ) {
    const found = await Promise.all(
      venueKeys.map((v) =>
        this.predictions
          .search(v, query, FOUND_PER_VENUE, query ? undefined : category)
          .then(
            (events) => ({ venue: v, events, error: null }),
            (error: unknown) => ({
              venue: v,
              events: [] as VenueEvent[],
              error: error instanceof Error ? error.message : String(error),
            }),
          ),
      ),
    );
    const failed = found.filter((f) => f.error);
    if (failed.length >= venueKeys.length - 1 && failed.length)
      throw new ToolInputError(
        `Comparing needs at least two venues answering: ${failed.map((f) => `${this.venues.get(f.venue).name}: ${f.error}`).join(' ')}`,
      );

    let groups = groupEvents(found.map((f) => f.events));
    // Each venue lists its own busiest: look each event only one venue
    // listed up on the others, by its teams or title, and group again.
    if (groups.filter((g) => g.length > 1).length < limit) {
      const answering = found.filter((f) => !f.error);
      const alone = groups
        .filter((g) => g.length === 1)
        .slice(0, LOOKUPS)
        .map((g) => g[0]);
      const more = await atMost(
        alone.flatMap((e) =>
          answering
            .filter((f) => f.venue !== e.venue)
            .map((f) => ({ venue: f.venue, words: lookupOf(e.title) })),
        ),
        AT_ONCE,
        ({ venue, words }) =>
          words
            ? this.predictions.search(venue, words, 3).catch(() => [])
            : Promise.resolve([] as VenueEvent[]),
      );
      const extra = more.flat();
      groups = groupEvents(
        answering.map((f) => {
          const ids = new Set(f.events.map((e) => e.id));
          const added = extra.filter(
            (e) => e.venue === f.venue && !ids.has(e.id) && ids.add(e.id),
          );
          return [...f.events, ...added];
        }),
      );
    }
    const shared = groups.filter((g) => g.length > 1).slice(0, limit);
    const comparisons = (
      await Promise.all(shared.map((g) => this.comparison(g)))
    ).filter((c) => c.lines.length);
    const onlyOn = venueKeys.flatMap((v) => {
      const alone = groups.filter((g) => g.length === 1 && g[0].venue === v);
      return alone.length
        ? [
            {
              venue: v,
              venueName: this.venues.get(v).name,
              titles: alone.slice(0, 5).map((g) => g[0].title),
            },
          ]
        : [];
    });
    return {
      comparisons,
      onlyOn,
      ...(failed.length && {
        unavailable: failed.map(
          (f) => `${this.venues.get(f.venue).name}: ${f.error}`,
        ),
      }),
    };
  }

  /**
   * What `usd` buys on each leg, walked through each venue's book now,
   * most shares first: the first is the best price for that amount.
   */
  async bestPrice(legs: Leg[], usd: number) {
    const amount = round(Number(usd), 2);
    if (!(amount >= MIN_BET_USD && amount <= MAX_BET_USD))
      throw new ToolInputError(
        `A bet is ${dollars(MIN_BET_USD)} to ${dollars(MAX_BET_USD)}.`,
      );
    if (legs.length < 2 || legs.length > 4)
      throw new ToolInputError(
        'Give two to four legs: the same bet on different venues, as prediction_compare gives them.',
      );
    if (new Set(legs.map((l) => l.venue)).size !== legs.length)
      throw new ToolInputError('Each leg is on a different venue.');
    const quotes = await Promise.all(
      legs.map((leg) => this.legQuote(leg, amount)),
    );
    quotes.sort(
      (a, b) =>
        Number(!!a.error) - Number(!!b.error) ||
        Number(a.partial) - Number(b.partial) ||
        b.shares - a.shares,
    );
    const best = quotes[0]?.error ? null : quotes[0];
    return {
      amountUsd: amount,
      quotes,
      best: best ? best.venue : null,
      ...(best &&
        quotes[1] &&
        !quotes[1].error && {
          extraUsd: round(best.shares - quotes[1].shares, 2),
        }),
    };
  }

  private async legQuote(leg: Leg, usd: number): Promise<LegQuote> {
    const venue = this.venues.get(leg.venue);
    const base = {
      ...leg,
      venueName: venue.name,
      question: '',
      shares: 0,
      avgPrice: 0,
      usd: 0,
      partial: true,
      payoutUsd: 0,
    };
    try {
      const market = await venue.market(leg.marketId);
      const outcome = market.outcomes.find(
        (o) => o.name.toLowerCase() === leg.outcome.trim().toLowerCase(),
      );
      if (!outcome)
        return {
          ...base,
          question: market.question,
          error: `Its outcomes are ${sideNames(market).join(', ')}.`,
        };
      if (!market.acceptingOrders)
        return {
          ...base,
          question: market.question,
          error: 'It has stopped trading.',
        };
      const book = await venue.book({
        marketId: market.id,
        outcome: outcome.name,
        tokenId: outcome.tokenId,
      });
      const fill = buyFill(book.asks, usd);
      return {
        ...leg,
        outcome: outcome.name,
        venueName: venue.name,
        question: market.question,
        shares: round(fill.shares, 4),
        avgPrice: round(fill.avgPrice, 4),
        usd: round(fill.usd, 2),
        partial: fill.partial,
        payoutUsd: round(fill.shares, 2),
        ...(!fill.shares && { error: 'Nobody is selling it right now.' }),
      };
    } catch (error) {
      return {
        ...base,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** A group of the same event on several venues: each bet they share, each side with every venue's price and ask. */
  private async comparison(group: VenueEvent[]): Promise<Comparison> {
    const [anchor, ...others] = group;
    // Each bet of the first venue's, with the same bet on each other venue.
    const lines = anchor.markets
      .map((m) => ({
        markets: [
          { event: anchor, market: m },
          ...others.flatMap((e) => {
            const pair = matchMarkets(anchor, e).find(([a]) => a.id === m.id);
            return pair ? [{ event: e, market: pair[1] }] : [];
          }),
        ],
      }))
      .filter((l) => l.markets.length > 1)
      .slice(0, LINES_PER_EVENT);

    // Sides by position (Yes/No, Up/Down: each venue's names for them), read from each book.
    const asks = new Map<string, number | null>();
    const refs = lines.flatMap((l) =>
      l.markets.flatMap(({ event, market }) =>
        market.outcomes.map((o) => ({
          venue: event.venue,
          market,
          outcome: o,
        })),
      ),
    );
    await atMost(refs, AT_ONCE, async ({ venue, market, outcome }) => {
      const key = `${venue}:${market.id}:${outcome.name}`;
      try {
        const book = await this.venues.get(venue).book({
          marketId: market.id,
          outcome: outcome.name,
          tokenId: outcome.tokenId,
        });
        const prices = book.asks
          .filter((l) => Number(l.price) > 0 && Number(l.size) > 0)
          .map((l) => Number(l.price));
        asks.set(key, prices.length ? Math.min(...prices) : null);
      } catch {
        asks.set(key, null);
      }
    });

    return {
      title: anchor.title,
      endDate: anchor.endDate,
      events: group.map((e) => ({
        venue: e.venue,
        venueName: e.venueName,
        title: e.title,
        url: e.url,
      })),
      lines: lines.map(({ markets }) => {
        const first = markets[0].market;
        const sides = first.outcomes.length;
        return {
          label: first.label ?? first.question,
          sides: Array.from({ length: sides }, (_, i) => {
            const quotes: CompareQuote[] = markets.flatMap(
              ({ event, market }) => {
                // Yes/No (Up/Down) by position; named sides (teams) by name.
                const outcome = isBinary(first)
                  ? market.outcomes[i]
                  : market.outcomes.find(
                      (o) =>
                        o.name.toLowerCase() ===
                        first.outcomes[i].name.toLowerCase(),
                    );
                if (!outcome) return [];
                const venue = this.venues.get(event.venue);
                return [
                  {
                    venue: event.venue,
                    venueName: event.venueName,
                    marketId: market.id,
                    question: market.question,
                    outcome: outcome.name,
                    price: outcome.price,
                    ask:
                      asks.get(`${event.venue}:${market.id}:${outcome.name}`) ??
                      null,
                    url: venue.marketLink(market),
                    rules: market.rules
                      ? market.rules.slice(0, RULES_CHARS)
                      : null,
                  },
                ];
              },
            );
            // Only a price someone sells at can be bought: venues without sellers aren't compared.
            const selling = quotes.flatMap((q) =>
              q.ask === null ? [] : [q.ask],
            );
            const cheapest = quotes
              .filter((q) => q.ask !== null)
              .reduce<CompareQuote | null>(
                (a, b) => (!a || b.ask! < a.ask! ? b : a),
                null,
              );
            return {
              name: first.outcomes[i].name,
              quotes,
              best: quotes.length > 1 ? (cheapest?.venue ?? null) : null,
              gap:
                selling.length > 1
                  ? round(Math.max(...selling) - Math.min(...selling), 4)
                  : 0,
            };
          }),
        };
      }),
    };
  }
}
