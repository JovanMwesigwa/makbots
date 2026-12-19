import { describe, expect, it } from 'vitest';
import { movesFrom, type Shot } from './market-tape.js';

const shot = (minutesAgo: number, prices: Record<string, number>): Shot => ({
  at: 100 * 60_000 - minutesAgo * 60_000,
  prices: new Map(Object.entries(prices)),
});

describe('movesFrom', () => {
  it('measures from the newest snapshot old enough, and not a stale one', () => {
    const now = shot(0, { ETH: 102, SOL: 95 });
    const shots = [
      shot(61, { ETH: 100 }),
      shot(20, { ETH: 101, SOL: 100 }),
      shot(16, { ETH: 100, SOL: 100 }),
      shot(5, { ETH: 90, SOL: 50 }),
      now,
    ];
    expect(movesFrom(shots, now).get('ETH')).toEqual({
      change15m: 2,
      change1h: 2,
    });
    // No snapshot an hour back for SOL; a 20-minute-old one is too young.
    expect(movesFrom(shots, now).get('SOL')).toEqual({
      change15m: -5,
      change1h: null,
    });
    // Nothing old enough yet.
    expect(movesFrom([shot(5, { ETH: 1 }), now], now).get('ETH')).toEqual({
      change15m: null,
      change1h: null,
    });
  });
});
