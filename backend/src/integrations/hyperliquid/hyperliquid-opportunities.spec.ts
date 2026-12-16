import { describe, expect, it } from 'vitest';
import type { PerpMarket } from './hyperliquid-markets.js';
import { moodOf, universe, watchList } from './hyperliquid-opportunities.js';

const market = (
  name: string,
  volume: number,
  over: Partial<PerpMarket> = {},
): PerpMarket => ({
  name,
  dex: name.includes(':') ? name.split(':')[0] : '',
  assetId: 0,
  szDecimals: 2,
  maxLeverage: 20,
  isolatedOnly: false,
  markPx: 100,
  prevDayPx: 100,
  funding: 0.0000125,
  dayVolumeUsd: volume,
  ...over,
});

describe('opportunities', () => {
  it("scans the busiest markets, then the user's own", () => {
    const markets = [
      market('BTC', 5e9),
      market('ETH', 2e9),
      market('DOGE', 5e5), // too thin
      market('SOL', 1e9),
      market('xyz:GOLD', 3e6),
    ];
    expect(universe(markets, [], 2)).toEqual(['BTC', 'ETH']);
    // Rules name GOLD and DOGE: both scanned, named as Hyperliquid names them.
    expect(universe(markets, ['xyz:gold', 'doge', 'btc'], 2)).toEqual([
      'BTC',
      'ETH',
      'xyz:GOLD',
      'DOGE',
    ]);
  });

  it("reads the market's mood from the trends", () => {
    expect(moodOf(['down', 'down', 'up', 'sideways'])).toMatchObject({
      up: 1,
      down: 2,
      sideways: 1,
      scanned: 4,
      lean: 'down',
    });
    expect(moodOf(['up', 'down', 'sideways', null]).lean).toBe('mixed');
    expect(moodOf([]).lean).toBe('mixed');
  });

  it('lists big movers and crowded funding, most notable first', () => {
    const markets = [
      market('BTC', 5e9), // quiet
      market('ETH', 2e9, { markPx: 108, prevDayPx: 100 }), // +8%
      market('SOL', 1e9, { funding: -0.0001 }), // shorts pay 0.01%/h
      market('HYPE', 1e8, { markPx: 96, prevDayPx: 100 }), // -4%
      market('MEME', 1e7, { markPx: 50, prevDayPx: 100 }), // -50%, but thin
      market('THIN', 1e3, { markPx: 150, prevDayPx: 100 }), // too thin
    ];
    const list = watchList(markets, new Map([['ETH', 'up']]));
    expect(list.map((w) => w.market)).toEqual(['ETH', 'SOL', 'HYPE']);
    expect(list[0]).toMatchObject({
      change24hPercent: 8,
      trend: 'up',
      why: ['Up 8% in 24 hours'],
    });
    expect(list[1].why).toEqual([
      'Shorts are crowded: they pay longs 0.01% an hour',
    ]);
    expect(list[2].why).toEqual(['Down 4% in 24 hours']);
  });
});
