import { Injectable } from '@nestjs/common';
import type {
  HistoryRange,
  OutcomeRef,
  PredictionCategory,
  PredictionVenue,
} from '../predictions/prediction-venue.js';
import { eventOf, marketOf } from './polymarket-markets.js';
import { PolymarketTrading } from './polymarket-trading.js';
import { PolymarketApi } from './polymarket.api.js';

export const POLYMARKET_VENUE = 'polymarket';
const SITE = 'https://polymarket.com';

/**
 * Polymarket as a prediction venue: its public APIs (Gamma for events and
 * markets, the CLOB for order books, the data API for price history), and
 * live bets from the user's own account (PolymarketTrading).
 */
@Injectable()
export class PolymarketVenue implements PredictionVenue {
  readonly key = POLYMARKET_VENUE;
  readonly name = 'Polymarket';
  /** Polymarket's tags, by the same names. */
  readonly categories: readonly PredictionCategory[] = [
    'sports',
    'crypto',
    'politics',
    'tech',
    'commodities',
    'weather',
    'finance',
  ];
  readonly marketIdHint = 'a number, e.g. "516710"';
  readonly live: PolymarketTrading;

  constructor(
    private readonly api: PolymarketApi,
    trading: PolymarketTrading,
  ) {
    this.live = trading;
  }

  async search(query: string, limit: number) {
    return this.open(await this.api.search(query, limit));
  }

  async trending(limit: number, category?: PredictionCategory) {
    // A few spare: some come back closed or without open markets.
    return this.open(await this.api.trending(limit + 5, category));
  }

  async market(id: string) {
    return marketOf(await this.api.market(id));
  }

  book(ref: OutcomeRef) {
    return this.api.book(ref.tokenId);
  }

  history(ref: OutcomeRef, range: HistoryRange) {
    return this.api.history(ref.tokenId, range);
  }

  marketLink(market: { slug: string | null }) {
    return market.slug ? `${SITE}/market/${market.slug}` : SITE;
  }

  eventLink(event: { slug: string | null }) {
    return event.slug ? `${SITE}/event/${event.slug}` : SITE;
  }

  private open(events: Awaited<ReturnType<PolymarketApi['search']>>) {
    return events
      .filter((e) => !e.closed)
      .map((e) => eventOf(e))
      .filter((e) => e.markets.length);
  }
}
