import { Injectable } from '@nestjs/common';
import { summarize } from '../integrations/hyperliquid/hyperliquid-candles.js';
import { Hyperliquid } from '../integrations/hyperliquid/hyperliquid.service.js';
import { PredictionVenues } from '../integrations/predictions/prediction-venues.js';
import type { TradingFeeds } from './trading-playbooks.js';

/** Hours in a year: Hyperliquid's funding is hourly. */
const HOURS_A_YEAR = 24 * 365;

/**
 * What trading playbooks' triggers read: Hyperliquid's public market data
 * and the prediction venues' public markets. No account, no model.
 */
@Injectable()
export class PlaybookTradingFeeds implements TradingFeeds {
  constructor(
    private readonly hyperliquid: Hyperliquid,
    private readonly venues: PredictionVenues,
  ) {}

  async perp(market: string) {
    const m = await this.hyperliquid.market(market);
    const price = m.midPx ?? m.markPx;
    return {
      name: m.name,
      price,
      change24hPercent: m.prevDayPx
        ? ((m.markPx - m.prevDayPx) / m.prevDayPx) * 100
        : null,
      fundingAprPercent: (m.funding ?? 0) * HOURS_A_YEAR * 100,
    };
  }

  async trend(market: string): ReturnType<TradingFeeds['trend']> {
    const found = await this.hyperliquid.candles(market, '1h', 100);
    const summary = summarize(found.candles);
    return {
      trend: (summary?.trend ?? null) as 'up' | 'down' | 'sideways' | null,
      price: summary?.close ?? 0,
    };
  }

  /** On the first venue (Polymarket while it's the only one). */
  async events(topic: string, limit: number) {
    const [venue] = this.venues.all();
    if (!venue) return [];
    return topic ? venue.search(topic, limit) : venue.trending(limit);
  }
}
