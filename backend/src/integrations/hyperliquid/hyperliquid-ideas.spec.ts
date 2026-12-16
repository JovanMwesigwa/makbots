import { describe, expect, it } from 'vitest';
import type { Candle } from './hyperliquid-candles.js';
import { findIdeas } from './hyperliquid-ideas.js';

/** Candles closing at each price, each one ±1 around its close (ATR about 2). */
const series = (closes: number[]): Candle[] =>
  closes.map((c, i) => ({
    t: i * 60_000,
    o: i ? closes[i - 1] : c,
    h: c + 1,
    l: c - 1,
    c,
    v: 10,
  }));

const line = (n: number, from: number, step: number) =>
  Array.from({ length: n }, (_, i) => from + i * step);

describe('trade ideas', () => {
  it('finds a dip to buy and a breakout in an uptrend, with stops 1.5 ATR away', () => {
    const ideas = findIdeas('BTC', series(line(60, 100, 0.2)));
    const price = 100 + 59 * 0.2;
    expect(ideas.map((i) => i.setup).sort()).toEqual(['breakout', 'dip']);
    // Best scored first.
    expect(ideas[0].score).toBeGreaterThanOrEqual(ideas[1].score);
    const dip = ideas.find((i) => i.setup === 'dip')!;
    const breakout = ideas.find((i) => i.setup === 'breakout')!;
    expect(dip).toMatchObject({ side: 'long', trigger: 'below' });
    expect(Number(dip.triggerPrice)).toBeLessThan(price);
    expect(Number(dip.triggerPrice) - Number(dip.stopLoss)).toBeCloseTo(3, 0);
    expect(dip.rewardRisk).toBe(2);
    expect(breakout).toMatchObject({ side: 'long', trigger: 'above' });
    expect(Number(breakout.triggerPrice)).toBeGreaterThan(price + 1);
    expect(Number(breakout.takeProfit)).toBeGreaterThan(
      Number(breakout.triggerPrice),
    );
    expect(dip.reason).toContain('uptrend');
  });

  it('leaves out a level too far from the price', () => {
    // Rising fast: the 20 candle average is far behind, so no dip, only the breakout.
    const ideas = findIdeas('BTC', series(line(60, 100, 1)));
    expect(ideas.map((i) => i.setup)).toEqual(['breakout']);
  });

  it('finds shorts in a downtrend', () => {
    const ideas = findIdeas('ETH', series(line(60, 200, -0.2)));
    expect(ideas.map((i) => i.setup).sort()).toEqual(['breakdown', 'rally']);
    for (const idea of ideas) {
      expect(idea.side).toBe('short');
      expect(Number(idea.stopLoss)).toBeGreaterThan(Number(idea.triggerPrice));
      expect(Number(idea.takeProfit)).toBeLessThan(Number(idea.triggerPrice));
    }
  });

  it('trades the edges of a wide sideways range', () => {
    // Between about 90 and 110, ending in the middle.
    const closes = Array.from(
      { length: 60 },
      (_, i) => 100 + 9 * Math.sin((i * Math.PI) / 8),
    );
    closes.push(100);
    const ideas = findIdeas('SOL', series(closes));
    expect(ideas.length).toBeGreaterThan(0);
    for (const idea of ideas) {
      expect(['range_low', 'range_high']).toContain(idea.setup);
      expect(idea.distanceAtrs).toBeLessThanOrEqual(3);
    }
  });

  it('scores a setup from 0 to 100: a stronger trend and a nearer level score higher', () => {
    const gentle = findIdeas('BTC', series(line(60, 100, 0.1)));
    const steady = findIdeas('BTC', series(line(60, 100, 0.25)));
    for (const idea of [...gentle, ...steady]) {
      expect(idea.score).toBeGreaterThanOrEqual(0);
      expect(idea.score).toBeLessThanOrEqual(100);
      // 2:1 is halfway between 1:1 (nothing) and 3:1 (full).
      expect(idea.scoreParts.rewardRisk).toBe(50);
    }
    const trendOf = (ideas: typeof gentle) =>
      ideas.find((i) => i.setup === 'breakout')!.scoreParts.trend;
    expect(trendOf(steady)).toBeGreaterThan(trendOf(gentle));
    // The nearer of two setups is nearer in its score too.
    const [a, b] = [...steady].sort((x, y) => x.distanceAtrs - y.distanceAtrs);
    expect(a.scoreParts.nearness).toBeGreaterThan(b.scoreParts.nearness);
  });

  it('needs enough candles for a trend', () => {
    expect(findIdeas('BTC', series(line(30, 100, 1)))).toEqual([]);
  });
});
