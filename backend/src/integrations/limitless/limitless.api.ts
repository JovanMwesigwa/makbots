import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import type {
  HistoryRange,
  PricePoint,
} from '../predictions/prediction-venue.js';
import type { LimitlessBook, LimitlessMarket } from './limitless-markets.js';

const API = 'https://api.limitless.exchange';
/** The most markets Limitless lists in one page. */
export const PAGE = 25;

/** Its price history intervals, for each range. */
const INTERVAL: Record<HistoryRange, string> = {
  '1d': '1d',
  '1w': '1w',
  '1m': '1m',
  max: 'all',
};

/** How long an order book is reused. */
const BOOK_KEPT_MS = 3_000;

const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/i;

/**
 * Limitless's public API, read-only (no key): active markets and groups,
 * search, a market, its order book and price history. Tests replace it with
 * a fake Limitless.
 */
@Injectable()
export class LimitlessApi {
  private async get<T>(path: string): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404)
      throw new ToolInputError('Limitless has no such market.');
    if (response.status === 429)
      throw new IntegrationApiError(
        429,
        'Limitless is answering too many requests right now; try again shortly.',
      );
    if (response.status >= 400 && response.status < 500)
      throw new ToolInputError(
        `Limitless refused the request (${response.status}).`,
      );
    if (!response.ok)
      throw new IntegrationApiError(
        response.status,
        `Limitless didn't answer (${response.status}); try again shortly.`,
      );
    return (await response.json()) as T;
  }

  /** Active markets and groups, Limitless's trending first, a page of PAGE. */
  async trending(page: number): Promise<LimitlessMarket[]> {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE),
      sortBy: 'trending',
    });
    const found = await this.get<{ data?: LimitlessMarket[] }>(
      `/markets/active?${params}`,
    );
    return found.data ?? [];
  }

  /** Markets and groups matching words. */
  async search(query: string, limit: number): Promise<LimitlessMarket[]> {
    const params = new URLSearchParams({
      query,
      limit: String(Math.min(limit, PAGE)),
    });
    const found = await this.get<{ markets?: LimitlessMarket[] }>(
      `/markets/search?${params}`,
    );
    return found.markets ?? [];
  }

  /** A market or a group, by its slug. */
  async market(slug: string): Promise<LimitlessMarket> {
    if (!SLUG.test(slug))
      throw new ToolInputError(
        'A Limitless market id is its slug, as prediction_search gives it (e.g. "sevilla-1797238803293").',
      );
    return this.get<LimitlessMarket>(`/markets/${encodeURIComponent(slug)}`);
  }

  /** Books asked for in the last few seconds: a market's Yes and No are one book. */
  private readonly books = new Map<
    string,
    { at: number; book: Promise<LimitlessBook> }
  >();

  /** A market's order book (its Yes side), the same answer for a few seconds. */
  book(slug: string): Promise<LimitlessBook> {
    const now = Date.now();
    const kept = this.books.get(slug);
    if (kept && now - kept.at < BOOK_KEPT_MS) return kept.book;
    for (const [key, k] of this.books)
      if (now - k.at >= BOOK_KEPT_MS) this.books.delete(key);
    const book = this.get<LimitlessBook>(
      `/markets/${encodeURIComponent(slug)}/orderbook`,
    );
    this.books.set(slug, { at: now, book });
    book.catch(() => this.books.delete(slug));
    return book;
  }

  /** A market's Yes price over a range, oldest first. */
  async history(slug: string, range: HistoryRange): Promise<PricePoint[]> {
    const found = await this.get<{
      prices?: { timestamp: string | number; price: number }[];
    }>(
      `/markets/${encodeURIComponent(slug)}/historical-price?interval=${INTERVAL[range]}`,
    );
    return (found.prices ?? [])
      .map((p) => ({
        timestamp: Math.floor(Number(p.timestamp) / 1000),
        price: Number(p.price),
      }))
      .filter((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.price))
      .sort((a, b) => a.timestamp - b.timestamp);
  }
}
