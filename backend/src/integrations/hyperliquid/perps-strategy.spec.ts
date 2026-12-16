import { describe, expect, it } from 'vitest';
import {
  firstStop,
  paperExit,
  pnl,
  strategyProblems,
  trail,
  triggered,
  type StrategyInput,
} from './perps-strategy.js';

const breakout: StrategyInput = {
  market: 'BTC',
  side: 'long',
  trigger: 'above',
  triggerPrice: '100000',
  sizeUsd: '500',
  leverage: 5,
  stopLoss: '97000',
  takeProfit: '110000',
};

describe('perps strategies', () => {
  it('takes a strategy whose trigger is still ahead of the price, with stops on the right sides', () => {
    expect(strategyProblems(breakout, 95_000)).toEqual([]);
    expect(
      strategyProblems(
        {
          ...breakout,
          side: 'short',
          trigger: 'below',
          triggerPrice: '90000',
          stopLoss: '92000',
          takeProfit: '80000',
        },
        95_000,
      ),
    ).toEqual([]);
  });

  it('refuses a trigger the price has already reached, and stops on the wrong side of the level', () => {
    expect(strategyProblems(breakout, 100_500).join(' ')).toMatch(
      /^BTC is at \$100,500 now, already above the trigger level of \$100,000, so the strategy would fire at once\. For a breakout, set a level above \$100,500/,
    );
    const wrong = strategyProblems(
      { ...breakout, stopLoss: '101000', takeProfit: '99000' },
      95_000,
    ).join(' ');
    expect(wrong).toMatch(
      /stop loss must be below where it opens \(the trigger level, \$100,000\)/,
    );
    expect(wrong).toMatch(/take profit must be above where it opens/);
  });

  it('refuses bad numbers: size, leverage, trailing percent, how long it waits', () => {
    const bad = strategyProblems(
      {
        ...breakout,
        sizeUsd: '0',
        leverage: 2.5,
        trailPercent: 80,
        expiresInHours: 24 * 365,
      },
      95_000,
    ).join(' ');
    expect(bad).toMatch(/size in USD must be above 0/);
    expect(bad).toMatch(/whole number/);
    expect(bad).toMatch(/trailing stop must be from/);
    expect(bad).toMatch(/at most 90 days/);
  });

  it('fires when the price reaches the level from its side', () => {
    const above = { trigger: 'above' as const, triggerPrice: 100 };
    expect(triggered(above, 99.9)).toBe(false);
    expect(triggered(above, 100)).toBe(true);
    const below = { trigger: 'below' as const, triggerPrice: 100 };
    expect(triggered(below, 100.1)).toBe(false);
    expect(triggered(below, 99)).toBe(true);
  });

  it('starts with the tighter of the stop loss and the trailing stop', () => {
    expect(
      firstStop({ isLong: true, stopLoss: 95, trailPercent: 2 }, 100),
    ).toBe(98);
    expect(
      firstStop({ isLong: true, stopLoss: 99, trailPercent: 2 }, 100),
    ).toBe(99);
    expect(firstStop({ isLong: false, trailPercent: 2 }, 100)).toBe(102);
    expect(firstStop({ isLong: true }, 100)).toBeUndefined();
  });

  it('moves a trailing stop with the best price, never back', () => {
    const long = { isLong: true, trailPercent: 2 };
    let state = { peak: 100, stop: 98 };
    const up = trail(long, state, 110);
    expect(up).toMatchObject({ peak: 110, moved: true });
    expect(up.stop).toBeCloseTo(107.8);
    state = { peak: up.peak, stop: up.stop };
    // Down: the best price and the stop stay.
    expect(trail(long, state, 105)).toEqual({ ...state, moved: false });
    // A move too small to be worth replacing the order.
    expect(trail(long, state, 110.05).moved).toBe(false);

    const short = trail(
      { isLong: false, trailPercent: 2 },
      { peak: 100, stop: 102 },
      90,
    );
    expect(short.moved).toBe(true);
    expect(short.stop).toBeCloseTo(91.8);
  });

  it('closes a paper position at its stop or take profit, at the price seen', () => {
    const long = { isLong: true, takeProfit: 120 };
    expect(paperExit(long, 95, 100)).toBeNull();
    expect(paperExit(long, 95, 94)).toEqual({ price: 94, why: 'stop loss' });
    expect(paperExit(long, 95, 121)).toEqual({
      price: 121,
      why: 'take profit',
    });
    expect(paperExit({ isLong: false, takeProfit: 80 }, 105, 106)).toEqual({
      price: 106,
      why: 'stop loss',
    });
  });

  it('works out a result before fees, for longs and shorts', () => {
    expect(pnl(true, 0.5, 100, 110)).toBe(5);
    expect(pnl(false, 0.5, 100, 110)).toBe(-5);
  });
});
