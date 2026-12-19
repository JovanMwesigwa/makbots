import { Injectable } from '@nestjs/common';
import type { PerpMarket } from '../integrations/hyperliquid/hyperliquid-markets.js';
import { Hyperliquid } from '../integrations/hyperliquid/hyperliquid.service.js';
import { SCOUT_MIN_VOLUME_USD } from './session-book.js';

/** The tape keeps a snapshot of every liquid market's price this often… */
const SHOT_EVERY_MS = 60_000;
/** …for this long (enough for an hour's move). */
const KEEP_MS = 75 * 60_000;

/** Every liquid market's price at one moment. */
export interface Shot {
  at: number;
  prices: Map<string, number>;
}

/** How far a market moved lately, in %: null until the tape reaches back that far. */
export interface Move {
  change15m: number | null;
  change1h: number | null;
}

/**
 * The price change since `ago` before the latest shot, from the newest
 * shot at least that old (but not much older): null without one.
 */
function changeSince(
  shots: Shot[],
  now: Shot,
  market: string,
  ago: number,
): number | null {
  const price = now.prices.get(market);
  if (price === undefined) return null;
  for (let i = shots.length - 1; i >= 0; i--) {
    const shot = shots[i];
    const age = now.at - shot.at;
    if (age < ago) continue;
    if (age > ago * 1.5) return null;
    const then = shot.prices.get(market);
    return then ? ((price - then) / then) * 100 : null;
  }
  return null;
}

/** Each market's moves over the last 15 minutes and hour, from the tape. */
export function movesFrom(shots: Shot[], now: Shot): Map<string, Move> {
  return new Map(
    [...now.prices.keys()].map((market) => [
      market,
      {
        change15m: changeSince(shots, now, market, 15 * 60_000),
        change1h: changeSince(shots, now, market, 60 * 60_000),
      },
    ]),
  );
}

/**
 * Hyperliquid's liquid markets over the last hour, kept in memory: what
 * the scout's lookout and scans read for what's moving now (a day's move
 * barely changes in minutes). One tape for every session; it starts again
 * when the server does, so short moves show after 15 minutes of it.
 */
@Injectable()
export class MarketTape {
  private shots: Shot[] = [];

  constructor(private readonly hyperliquid: Hyperliquid) {}

  /** Every market now, and how far the liquid ones moved lately. */
  async read(): Promise<{ markets: PerpMarket[]; moves: Map<string, Move> }> {
    const markets = await this.hyperliquid.allMarkets();
    const now: Shot = {
      at: Date.now(),
      prices: new Map(
        markets
          .filter(
            (m) =>
              m.markPx > 0 && (m.dayVolumeUsd ?? 0) >= SCOUT_MIN_VOLUME_USD,
          )
          .map((m) => [m.name, m.midPx ?? m.markPx]),
      ),
    };
    const last = this.shots.at(-1);
    if (!last || now.at - last.at >= SHOT_EVERY_MS) this.remember(now);
    return { markets, moves: movesFrom(this.shots, now) };
  }

  /** Keeps a snapshot (in order), forgetting what's past the hour. */
  remember(shot: Shot) {
    this.shots = [
      ...this.shots.filter((s) => s.at < shot.at && shot.at - s.at <= KEEP_MS),
      shot,
    ];
  }
}
