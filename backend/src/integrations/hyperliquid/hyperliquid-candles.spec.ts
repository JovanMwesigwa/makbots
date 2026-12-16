import { describe, expect, it } from 'vitest';
import { atr, sma, summarize, type Candle } from './hyperliquid-candles.js';

/** Candles closing at each price, each one ±1 around its close. */
const series = (closes: number[]): Candle[] =>
  closes.map((c, i) => ({
    t: i * 60_000,
    o: i ? closes[i - 1] : c,
    h: c + 1,
    l: c - 1,
    c,
    v: 10,
  }));

describe('candles', () => {
  it('measures how far a candle normally moves (ATR)', () => {
    // Flat at 100, each candle 2 high to low: ATR 2.
    expect(atr(series(Array(20).fill(100)))).toBeCloseTo(2);
    // A gap counts: from a close of 100 to a candle at 110 ±1 is 11.
    const gapped = series([...Array(15).fill(100), 110]);
    expect(atr(gapped)!).toBeGreaterThan(2);
    expect(atr(series([1, 2, 3]))).toBeNull();
  });

  it('averages closes over the last n candles', () => {
    expect(sma(series([1, 2, 3, 4]), 2)).toBe(3.5);
    expect(sma(series([1]), 2)).toBeNull();
  });

  it('reads the trend, recent high and low, and stops outside the noise', () => {
    const rising = series(Array.from({ length: 60 }, (_, i) => 100 + i));
    const s = summarize(rising)!;
    expect(s).toMatchObject({
      close: 159,
      trend: 'up',
      recentHigh: 160,
      recentLow: 139,
      high: 160,
      low: 99,
    });
    expect(s.atr).toBeCloseTo(2, 1);
    expect(s.stopForLong).toBeCloseTo(159 - 1.5 * s.atr!, 3);
    expect(s.stopForShort).toBeCloseTo(159 + 1.5 * s.atr!, 3);
    expect(s.changePercent).toBeCloseTo(59, 0);

    const falling = series(Array.from({ length: 60 }, (_, i) => 200 - i));
    expect(summarize(falling)!.trend).toBe('down');
    // Too few candles for a trend or ATR: left out.
    expect(summarize(series([1, 2, 3]))).not.toHaveProperty('trend');
    expect(summarize([])).toBeNull();
  });
});
