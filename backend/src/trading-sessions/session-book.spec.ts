import {
  bookOf,
  drawdownHit,
  moveStrength,
  moveWords,
  notableMarkets,
  openProblems,
  paperFill,
  rulesProblems,
  stopFor,
  trailedStop,
  type BookTrade,
  type SessionRules,
} from './session-book.js';

const RULES: SessionRules = {
  markets: ['BTC', 'ETH'],
  maxLeverage: 5,
  stopLossPercent: 10,
  maxOpenPositions: 2,
  maxTradePercent: 50,
  maxDrawdownPercent: 30,
};

const long = (over: Partial<BookTrade> = {}): BookTrade => ({
  market: 'BTC',
  side: 'long',
  status: 'open',
  size: 0.01,
  entryPrice: 100_000,
  leverage: 5,
  marginUsd: 200,
  feesUsd: 0.45,
  ...over,
});

describe('session book', () => {
  it('values open positions at the price now, net of fees', () => {
    const book = bookOf(1000, [long()], new Map([['BTC', 102_000]]));
    expect(book).toMatchObject({
      unrealisedPnlUsd: 20,
      cashUsd: 999.55,
      equityUsd: 1019.55,
      totalPnlUsd: 19.55,
      marginUsedUsd: 200,
      availableUsd: 819.55,
      open: 1,
      closed: 0,
    });
  });

  it('counts closed trades as won or lost by their result', () => {
    const book = bookOf(
      1000,
      [
        long({ status: 'closed', pnlUsd: 30, feesUsd: 0.9 }),
        long({ market: 'ETH', status: 'closed', pnlUsd: -12, feesUsd: 0.9 }),
      ],
      new Map(),
    );
    expect(book).toMatchObject({
      realisedPnlUsd: 18,
      equityUsd: 1018,
      wins: 1,
      losses: 1,
      feesUsd: 1.8,
      open: 0,
    });
  });

  it('never lets a stop sit looser than the session limit', () => {
    // 10% of margin at 5x: a 2% move.
    expect(stopFor(RULES, true, 100_000, 5)).toBeCloseTo(98_000);
    expect(stopFor(RULES, true, 100_000, 5, 95_000)).toBeCloseTo(98_000);
    expect(stopFor(RULES, true, 100_000, 5, 99_000)).toBe(99_000);
    expect(stopFor(RULES, false, 100_000, 5, 105_000)).toBeCloseTo(102_000);
    expect(stopFor(RULES, false, 100_000, 5, 101_000)).toBe(101_000);
  });

  it('fills paper orders against the trader', () => {
    expect(paperFill(100_000, true)).toBeGreaterThan(100_000);
    expect(paperFill(100_000, false)).toBeLessThan(100_000);
  });

  it('refuses a trade that breaks the limits, saying which', () => {
    const book = bookOf(1000, [long()], new Map());
    const ask = {
      market: 'BTC',
      side: 'long' as const,
      marginUsd: 600,
      leverage: 10,
      price: 100_000,
      stopLoss: 101_000,
    };
    const problems = openProblems(RULES, book, [long()], ask).join(' ');
    expect(problems).toMatch(/5x leverage at most/);
    expect(problems).toMatch(/at most 50% of the budget/);
    expect(problems).toMatch(/already has a position in BTC/);
    expect(problems).toMatch(/stop loss goes below/);
    expect(
      openProblems(RULES, book, [long()], { ...ask, market: 'SOL' }).join(' '),
    ).toMatch(/isn't one of this session's markets/);
    expect(
      openProblems(RULES, book, [long()], {
        market: 'ETH',
        side: 'short',
        marginUsd: 100,
        leverage: 3,
        price: 4000,
        takeProfit: 3800,
      }),
    ).toEqual([]);
  });

  it('stops at the drawdown limit', () => {
    expect(drawdownHit(RULES, bookOf(1000, [], new Map()))).toBe(false);
    const lost = bookOf(
      1000,
      [long({ status: 'closed', pnlUsd: -300 })],
      new Map(),
    );
    expect(drawdownHit(RULES, lost)).toBe(true);
  });

  it('checks the rules are within bounds', () => {
    expect(rulesProblems(RULES)).toEqual([]);
    expect(
      rulesProblems({ ...RULES, maxLeverage: 0, markets: [] }),
    ).not.toEqual([]);
  });
});

describe('notableMarkets', () => {
  const market = (name: string, over: object) => ({
    name,
    dex: '',
    assetId: 0,
    szDecimals: 2,
    maxLeverage: 10,
    isolatedOnly: false,
    markPx: 100,
    prevDayPx: 100,
    funding: 0.0000125,
    dayVolumeUsd: 50_000_000,
    ...over,
  });

  it('finds the liquid markets moving a lot or crowded, most notable first', () => {
    expect(
      notableMarkets([
        market('CALM', {}),
        market('UP', { prevDayPx: 90 }),
        market('THIN', { prevDayPx: 50, dayVolumeUsd: 1_000_000 }),
        market('CROWD', { funding: -0.0002 }),
      ]),
    ).toEqual([
      {
        market: 'CROWD',
        weight: expect.closeTo(4, 5),
        why: 'funding -0.0200%/h (shorts crowded), $50M traded today',
      },
      {
        market: 'UP',
        weight: expect.closeTo(2.47, 2),
        why: 'up 11.1% in 24 hours, $50M traded today',
      },
    ]);
  });
});

describe('moveWords and moveStrength', () => {
  it('says the move that matters, and how strong it is', () => {
    expect(moveWords({ change15m: 1.84, change1h: 3.21 })).toBe(
      'up 1.8% in 15 minutes (+3.2% in the hour)',
    );
    expect(moveWords({ change15m: -0.4, change1h: -3.5 })).toBe(
      'down 3.5% in the hour (-0.4% in 15 minutes)',
    );
    expect(moveStrength({ change15m: 0.75, change1h: null })).toBe(0.5);
    expect(moveStrength({ change15m: 0.3, change1h: -6 })).toBe(2);
  });
});

describe('trailedStop', () => {
  // A long from 100 with its first stop at 95: a gap of 5.
  it('waits until a trade is up as much as it risked', () => {
    expect(trailedStop(true, 100, 5, 95, 103)).toBeNull();
    expect(trailedStop(true, 100, 5, 95, 105)).toBe(100);
  });

  it('follows the price at the gap, never back', () => {
    expect(trailedStop(true, 100, 5, 100, 112)).toBe(107);
    expect(trailedStop(true, 100, 5, 107, 110)).toBeNull();
  });

  it('skips moves under a tenth of the gap', () => {
    expect(trailedStop(true, 100, 5, 107, 112.4)).toBeNull();
    expect(trailedStop(true, 100, 5, 107, 112.5)).toBe(107.5);
  });

  it('works the other way for shorts', () => {
    expect(trailedStop(false, 100, 5, 105, 97)).toBeNull();
    expect(trailedStop(false, 100, 5, 105, 95)).toBe(100);
    expect(trailedStop(false, 100, 5, 100, 90)).toBe(95);
  });

  it('does nothing without a gap', () => {
    expect(trailedStop(true, 100, 0, 95, 200)).toBeNull();
  });
});
