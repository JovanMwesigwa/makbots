import { Injectable } from '@nestjs/common';
import { ToolInputError } from '../integration-tools.js';
import type { Event } from '../predictions/prediction-markets.js';
import type {
  HistoryRange,
  OutcomeRef,
  PredictionCategory,
  PredictionVenue,
} from '../predictions/prediction-venue.js';
import {
  bookOf,
  domainsOf,
  eventOf,
  isFirst,
  marketOf,
  type LimitlessMarket,
} from './limitless-markets.js';
import { LimitlessTrading } from './limitless-trading.js';
import { LimitlessApi } from './limitless.api.js';

export const LIMITLESS_VENUE = 'limitless';
const SITE = 'https://limitless.exchange';

/** Our categories, as Limitless's domains name them. */
const DOMAIN: Partial<Record<PredictionCategory, string>> = {
  sports: 'sport',
  crypto: 'crypto',
  politics: 'politics',
  finance: 'finance',
};

/** Trending pages read at most, to fill a category. */
const MAX_PAGES = 4;
/** Markets decided sooner than this are left out of what's trending (5- and 15-minute ones: gone before anyone acts). */
const SOON_MS = 60 * 60_000;
/** Group titles kept, for a group's market read on its own. */
const GROUPS_KEPT = 500;

/**
 * Limitless (limitless.exchange, on Base) as a prediction venue: its public
 * API for markets, groups, order books and price history. Paper bets fill
 * at its real order book. Live bets from the user's own Limitless account
 * (LimitlessTrading), once makbots is set up as a Limitless partner.
 */
@Injectable()
export class LimitlessVenue implements PredictionVenue {
  readonly key = LIMITLESS_VENUE;
  readonly name = 'Limitless';
  readonly categories = Object.keys(DOMAIN) as PredictionCategory[];
  readonly marketIdHint = 'its slug, e.g. "sevilla-1797238803293"';
  /** Group slug → the group, for its title (a match's name). */
  private readonly groups = new Map<string, LimitlessMarket>();

  constructor(
    private readonly api: LimitlessApi,
    private readonly trading: LimitlessTrading,
  ) {}

  /** Live bets: only with makbots' partner token in the settings. */
  get live() {
    return this.trading.available ? this.trading : undefined;
  }

  async search(query: string, limit: number) {
    return this.events(await this.api.search(query, limit + 5)).slice(0, limit);
  }

  async trending(limit: number, category?: PredictionCategory) {
    const domain = category ? DOMAIN[category] : undefined;
    const soon = Date.now() + SOON_MS;
    const found: Event[] = [];
    for (let page = 1; page <= MAX_PAGES && found.length < limit; page++) {
      const markets = await this.api.trending(page);
      found.push(
        ...this.events(
          markets.filter(
            (m) =>
              (!domain || domainsOf(m).includes(domain)) &&
              !(m.expirationTimestamp && m.expirationTimestamp < soon),
          ),
        ),
      );
      if (markets.length < 25) break;
    }
    return found.slice(0, limit);
  }

  async market(id: string) {
    const m = await this.api.market(id);
    if (m.marketType === 'group' && m.markets?.length)
      throw new ToolInputError(
        `"${m.title}" is a group of markets on Limitless: bet on one of them (${m.markets.map((s) => `${s.title}: "${s.slug}"`).join(', ')}).`,
      );
    const group = m.groupSlug ? await this.group(m.groupSlug) : undefined;
    return marketOf(m, group);
  }

  async book(ref: OutcomeRef) {
    return bookOf(await this.api.book(ref.marketId), isFirst(ref.outcome));
  }

  async history(ref: OutcomeRef, range: HistoryRange) {
    const points = await this.api.history(ref.marketId, range);
    // Limitless gives the first outcome's price: the second's is what's left.
    return isFirst(ref.outcome)
      ? points
      : points.map((p) => ({
          ...p,
          price: Math.round((1 - p.price) * 1e6) / 1e6,
        }));
  }

  marketLink(market: { slug: string | null }) {
    return market.slug ? `${SITE}/markets/${market.slug}` : SITE;
  }

  eventLink(event: { slug: string | null }) {
    return this.marketLink(event);
  }

  private events(markets: LimitlessMarket[]) {
    return markets.flatMap((m) => {
      if (m.marketType === 'group') this.keep(m);
      const event = eventOf(m);
      return event ? [event] : [];
    });
  }

  /** A group by its slug (kept from listings, else read). */
  private async group(slug: string) {
    const kept = this.groups.get(slug);
    if (kept) return kept;
    const group = await this.api.market(slug).catch(() => undefined);
    if (group) this.keep(group);
    return group;
  }

  private keep(group: LimitlessMarket) {
    if (this.groups.size >= GROUPS_KEPT) this.groups.clear();
    this.groups.set(group.slug, { ...group, markets: undefined });
  }
}
