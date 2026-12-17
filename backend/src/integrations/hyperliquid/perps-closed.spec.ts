import { describe, expect, it } from 'vitest';
import type { PerpFill } from './hyperliquid.service.js';
import { closedResult, closedWords } from './perps-watch.js';

const fill = (f: Partial<PerpFill>): PerpFill => ({
  price: 100,
  size: 1,
  closedPnl: 0,
  fee: 0,
  orderId: 1,
  opening: false,
  liquidation: false,
  ...f,
});

const LONG = { side: 'long', market: 'BTC' };

describe('closedResult', () => {
  it('counts both fees and funding in the result, with average entry and exit', () => {
    const r = closedResult(
      [
        fill({ opening: true, price: 100, size: 1, fee: 0.1 }),
        fill({ opening: true, price: 110, size: 1, fee: 0.1 }),
        fill({ price: 120, size: 2, closedPnl: 30, fee: 0.2 }),
      ],
      -0.5,
      'Take Profit Market',
    );
    expect(r).toMatchObject({
      closedBy: 'take_profit',
      entryPrice: 105,
      exitPrice: 120,
      size: 2,
      feesUsd: expect.closeTo(0.4),
      fundingUsd: -0.5,
    });
    expect(r.pnlUsd).toBeCloseTo(29.1);
  });

  it('tells a stop loss, a liquidation and a plain close apart', () => {
    const closing = [fill({ closedPnl: -5 })];
    expect(closedResult(closing, 0, 'Stop Market').closedBy).toBe('stop_loss');
    expect(closedResult(closing, 0, 'Market').closedBy).toBe('closed');
    expect(closedResult(closing, 0, null).closedBy).toBe('closed');
    expect(
      closedResult([fill({ liquidation: true, closedPnl: -50 })], 0, null)
        .closedBy,
    ).toBe('liquidated');
  });

  it('adds up a position closed in parts', () => {
    const r = closedResult(
      [
        fill({ opening: true, price: 100, size: 2 }),
        fill({ price: 110, size: 1, closedPnl: 10 }),
        fill({ price: 90, size: 1, closedPnl: -10 }),
      ],
      null,
      null,
    );
    expect(r).toMatchObject({ exitPrice: 100, size: 2, pnlUsd: 0 });
    expect(r.fundingUsd).toBeNull();
  });

  it('has no result when Hyperliquid shows no closing fill', () => {
    expect(closedResult([], null, null)).toMatchObject({
      closedBy: 'closed',
      exitPrice: null,
      pnlUsd: null,
    });
  });
});

describe('closedWords', () => {
  it('says how it closed, where, from what entry, and the result after costs', () => {
    expect(
      closedWords(LONG, {
        closedBy: 'take_profit',
        entryPrice: 95000,
        exitPrice: 97200,
        size: 0.01,
        pnlUsd: 21.48,
        feesUsd: 0.42,
        fundingUsd: -0.1,
      }),
    ).toBe(
      'My long on BTC hit its take profit at $97,200 (entry $95,000). Result: +$21.48 (fees $0.42, funding -$0.10).',
    );
  });

  it('leaves out funding when there was none, and the result when unknown', () => {
    const base = {
      entryPrice: null,
      exitPrice: 90,
      size: 1,
      pnlUsd: -10.5,
      feesUsd: 0.5,
      fundingUsd: 0,
    };
    expect(closedWords(LONG, { ...base, closedBy: 'liquidated' })).toBe(
      'My long on BTC was liquidated at $90. Result: -$10.50 (fees $0.50).',
    );
    expect(
      closedWords(LONG, {
        ...base,
        closedBy: 'closed',
        exitPrice: null,
        pnlUsd: null,
      }),
    ).toBe('My long on BTC closed.');
  });
});
