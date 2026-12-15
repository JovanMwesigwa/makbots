import { describe, expect, it } from 'vitest';
import {
  assetIdOf,
  dexOf,
  liquidationEstimate,
  marketPrice,
  priceText,
  sizeText,
} from './hyperliquid-markets.js';

describe('Hyperliquid markets', () => {
  it('numbers assets on the main exchange and on builder exchanges', () => {
    expect(assetIdOf(0, 3)).toBe(3);
    // xyz is the first builder exchange: xyz:GOLD is its 4th market.
    expect(assetIdOf(1, 3)).toBe(110003);
    expect(dexOf('xyz:GOLD')).toBe('xyz');
    expect(dexOf('BTC')).toBe('');
  });

  it('writes prices with at most 5 significant figures and 6 − szDecimals decimals', () => {
    expect(priceText(97123.45, 5)).toBe('97123');
    expect(priceText(3456.789, 4)).toBe('3456.8');
    expect(priceText(0.0123456, 0)).toBe('0.012346');
    // szDecimals 4 leaves 2 decimals.
    expect(priceText(1.23456, 4)).toBe('1.23');
    expect(priceText(2650.5, 4)).toBe('2650.5');
    expect(() => priceText(0, 2)).toThrow();
  });

  it('rounds sizes down to the market’s decimals', () => {
    expect(sizeText(0.0123456, 4)).toBe('0.0123');
    expect(sizeText(1.99999, 2)).toBe('1.99');
    expect(sizeText(3, 2)).toBe('3');
    expect(sizeText(0.3, 1)).toBe('0.3');
  });

  it('prices orders meant to fill now past the price', () => {
    expect(marketPrice(100, true, 0.01, 2)).toBe('101');
    expect(marketPrice(100, false, 0.01, 2)).toBe('99');
  });

  it('estimates where an isolated position is liquidated', () => {
    const long = liquidationEstimate(100, true, 10, 50);
    expect(long).toBeGreaterThan(89);
    expect(long).toBeLessThan(91);
    const short = liquidationEstimate(100, false, 10, 50);
    expect(short).toBeGreaterThan(109);
    expect(short).toBeLessThan(111);
  });
});
