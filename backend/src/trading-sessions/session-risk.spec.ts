import {
  riskGuards,
  riskProblems,
  rulesInWords,
  rulesProblems,
  type OpenAsk,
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

const ask = (over: Partial<OpenAsk> = {}): OpenAsk => ({
  market: 'BTC',
  side: 'long',
  marginUsd: 200,
  leverage: 5,
  price: 100,
  ...over,
});

const calm = { atrPercent: 0.5, trend: 'up' as const };

describe('session risk level', () => {
  it('checks nothing without a level', () => {
    expect(
      riskProblems(RULES, 1000, ask({ marginUsd: 900 }), {
        atrPercent: 9,
        trend: 'down',
      }),
    ).toEqual([]);
  });

  it('caps what a trade may lose at its stop, by level', () => {
    expect(riskGuards(0).maxLossPercent).toBe(2);
    expect(riskGuards(100).maxLossPercent).toBe(15);
    const careful = { ...RULES, riskLevel: 0 };
    // $200 at 5x with the session's stop (10% of margin): $20, the cap on $1000.
    expect(riskProblems(careful, 1000, ask(), calm)).toEqual([]);
    expect(
      riskProblems(careful, 1000, ask({ marginUsd: 250 }), calm)[0],
    ).toContain('may lose at most $20 at its stop');
    // A tighter stop (1% under, 5% of margin at 5x) brings it inside.
    expect(
      riskProblems(careful, 1000, ask({ marginUsd: 250, stopLoss: 99 }), calm),
    ).toEqual([]);
  });

  it('keeps careful sessions out of markets swinging hard', () => {
    const wild = { atrPercent: 1.5, trend: 'up' as const };
    expect(
      riskProblems({ ...RULES, riskLevel: 0 }, 1000, ask(), wild)[0],
    ).toContain('swinging too hard');
    expect(
      riskProblems({ ...RULES, riskLevel: 80 }, 1000, ask(), wild),
    ).toEqual([]);
  });

  it('keeps careful sessions with the trend', () => {
    const down = { atrPercent: 0.5, trend: 'down' as const };
    const sideways = { atrPercent: 0.5, trend: 'sideways' as const };
    const careful = { ...RULES, riskLevel: 30 };
    expect(riskProblems(careful, 1000, ask(), down)[0]).toContain(
      'trades go with the trend',
    );
    expect(riskProblems(careful, 1000, ask({ side: 'short' }), down)).toEqual(
      [],
    );
    expect(riskProblems(careful, 1000, ask(), sideways)).toEqual([]);
    expect(
      riskProblems({ ...RULES, riskLevel: 50 }, 1000, ask(), down),
    ).toEqual([]);
  });

  it('skips the market checks when the candles are unknown', () => {
    expect(riskProblems({ ...RULES, riskLevel: 0 }, 1000, ask(), null)).toEqual(
      [],
    );
  });

  it('wants a whole level from 0 to 100, and tells the agents', () => {
    expect(rulesProblems({ ...RULES, riskLevel: 50 })).toEqual([]);
    expect(rulesProblems({ ...RULES, riskLevel: 101 })).toHaveLength(1);
    expect(rulesProblems({ ...RULES, riskLevel: 2.5 })).toHaveLength(1);
    expect(rulesInWords({ ...RULES, riskLevel: 20 }, 1000)).toContain(
      'Risk level: 20%',
    );
    expect(rulesInWords(RULES, 1000)).not.toContain('Risk level');
  });
});
