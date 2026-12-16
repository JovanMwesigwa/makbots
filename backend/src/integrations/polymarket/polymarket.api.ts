import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import type {
  BookLevel,
  GammaEvent,
  GammaMarket,
} from './polymarket-markets.js';

const GAMMA = 'https://gamma-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';
const DATA = 'https://data-api.polymarket.com';

export interface OrderBook {
  bids: BookLevel[];
  asks: BookLevel[];
}

export interface PricePoint {
  /** Unix seconds. */
  timestamp: number;
  price: number;
}

export type HistoryRange = '1d' | '1w' | '1m' | 'max';

/** Bucket sizes per range: about 100–150 points each (Polymarket's floors: 300 s for 1w, 600 s for 1m and max). */
const BUCKET: Record<HistoryRange, number> = {
  '1d': 900,
  '1w': 3600,
  '1m': 6 * 3600,
  max: 24 * 3600,
};

/**
 * Polymarket's public APIs, read-only (no key): Gamma for events and
 * markets, the CLOB for order books, the data API for price history.
 * Tests replace it with a fake Polymarket.
 */
@Injectable()
export class PolymarketApi {
  private async get<T>(url: string): Promise<T> {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404)
      throw new ToolInputError('Polymarket has no such market.');
    if (response.status >= 400 && response.status < 500)
      throw new ToolInputError(
        `Polymarket refused the request (${response.status}).`,
      );
    if (!response.ok)
      throw new IntegrationApiError(
        response.status,
        `Polymarket didn't answer (${response.status}); try again shortly.`,
      );
    return (await response.json()) as T;
  }

  /** Open events matching words, most traded first. */
  async search(query: string, limit: number): Promise<GammaEvent[]> {
    const params = new URLSearchParams({
      q: query,
      limit_per_type: String(limit),
      events_status: 'active',
    });
    const found = await this.get<{ events?: GammaEvent[] }>(
      `${GAMMA}/public-search?${params}`,
    );
    return found.events ?? [];
  }

  /** The most traded open events over the last day, in one of Polymarket's categories (its tag) if given. */
  async trending(limit: number, tag?: string): Promise<GammaEvent[]> {
    const params = new URLSearchParams({
      order: 'volume24hr',
      ascending: 'false',
      active: 'true',
      closed: 'false',
      limit: String(limit),
      ...(tag && { tag_slug: tag }),
    });
    return this.get<GammaEvent[]>(`${GAMMA}/events?${params}`);
  }

  async market(id: string): Promise<GammaMarket> {
    if (!/^\d{1,12}$/.test(id))
      throw new ToolInputError(
        'A Polymarket market id is a number, as polymarket_search gives it.',
      );
    return this.get<GammaMarket>(`${GAMMA}/markets/${id}`);
  }

  async book(tokenId: string): Promise<OrderBook> {
    const book = await this.get<Partial<OrderBook>>(
      `${CLOB}/book?token_id=${encodeURIComponent(tokenId)}`,
    );
    return { bids: book.bids ?? [], asks: book.asks ?? [] };
  }

  /** An outcome's price over a range, oldest first. */
  async history(tokenId: string, range: HistoryRange): Promise<PricePoint[]> {
    const params = new URLSearchParams({
      token_id: tokenId,
      interval: range,
      bucket_seconds: String(BUCKET[range]),
    });
    const found = await this.get<{
      data?: { timestamp: number; price: number }[];
    }>(`${DATA}/v2/prices-history?${params}`);
    return (found.data ?? []).map((p) => ({
      timestamp: Number(p.timestamp),
      price: Number(p.price),
    }));
  }
}
