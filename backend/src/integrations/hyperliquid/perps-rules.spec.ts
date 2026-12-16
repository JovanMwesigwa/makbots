import { describe, expect, it } from 'vitest';
import {
  checkRules,
  ruleProblems,
  triggerProblems,
  type PerpsRulesData,
  type PositionAsk,
} from './perps-rules.js';

const RULES: PerpsRulesData = {
  markets: ['BTC', 'xyz:GOLD'],
  sides: 'both',
  marginMode: 'isolated',
  maxLeverage: 5,
  maxPositionUsd: '1000',
  maxTotalUsd: '1500',
  maxOpenPositions: 2,
  dailyLossUsd: '100',
  requireStopLoss: true,
  maxLossPerTradeUsd: '50',
  strategy: null,
  paused: false,
  autonomy: 'autopilot',
};

const ASK: PositionAsk = {
  market: 'BTC',
  isLong: true,
  size: 0.005,
  entryPx: 100_000,
  leverage: 5,
  marginMode: 'isolated',
  stopLoss: 99_000,
};

const EMPTY = { positions: [], todayPnlUsd: 0 };

describe('perps rules', () => {
  it('passes a position within every rule', () => {
    expect(ruleProblems(RULES, ASK, EMPTY)).toEqual([]);
  });

  it('refuses markets, sides, leverage and margin the user did not allow', () => {
    const problems = ruleProblems(
      { ...RULES, sides: 'long' },
      {
        ...ASK,
        market: 'ETH',
        isLong: false,
        leverage: 10,
        marginMode: 'cross',
        stopLoss: 101_000,
      },
      EMPTY,
    );
    expect(problems.join(' ')).toMatch(/ETH isn't one of the markets/);
    expect(problems.join(' ')).toMatch(/only long/);
    expect(problems.join(' ')).toMatch(/10x leverage/);
    expect(problems.join(' ')).toMatch(/isolated margin only/);
  });

  it('counts what is already open against the sizes and the number of positions', () => {
    const account = {
      positions: [
        { market: 'BTC', isLong: true, valueUsd: 800 },
        { market: 'xyz:GOLD', isLong: false, valueUsd: 600 },
      ],
      todayPnlUsd: 0,
    };
    const problems = ruleProblems(RULES, ASK, account).join(' ');
    expect(problems).toMatch(/BTC position worth \$1300\.00/);
    expect(problems).toMatch(
      /All positions together would be worth \$1900\.00/,
    );
    // Adding to BTC opens no new position.
    expect(problems).not.toMatch(/open positions/);
    expect(
      ruleProblems(RULES, { ...ASK, market: 'ETH' }, account).join(' '),
    ).toMatch(/already 2 open positions/);
  });

  it('refuses an opposite position on the same market', () => {
    const account = {
      positions: [{ market: 'BTC', isLong: false, valueUsd: 100 }],
      todayPnlUsd: 0,
    };
    expect(ruleProblems(RULES, ASK, account).join(' ')).toMatch(
      /already a short on BTC/,
    );
  });

  it('stops new positions once the daily loss is reached, and when paused', () => {
    expect(
      ruleProblems(RULES, ASK, { positions: [], todayPnlUsd: -100 }).join(' '),
    ).toMatch(/daily limit of \$100/);
    expect(
      ruleProblems({ ...RULES, paused: true }, ASK, EMPTY).join(' '),
    ).toMatch(/paused/);
  });

  it('requires a stop loss, and caps what it may lose there', () => {
    expect(
      ruleProblems(RULES, { ...ASK, stopLoss: undefined }, EMPTY).join(' '),
    ).toMatch(/requires a stop loss/);
    // 0.005 BTC × $20,000 = $100 at the stop, over $50.
    expect(
      ruleProblems(RULES, { ...ASK, stopLoss: 80_000 }, EMPTY).join(' '),
    ).toMatch(/lose about \$100\.00/);
  });

  it('checks take profit and stop loss are on the right side of the price', () => {
    expect(triggerProblems(true, 100, 90, 110)).toEqual([]);
    expect(triggerProblems(true, 100, 105, 95)).toHaveLength(2);
    expect(triggerProblems(false, 100, 110, 90)).toEqual([]);
  });

  it('takes rules only when every one is set', () => {
    expect(checkRules({}).problems.length).toBeGreaterThan(5);
    const { rules, problems } = checkRules({
      markets: ['BTC', 'BTC', ' ETH '],
      sides: 'long',
      marginMode: 'cross',
      maxLeverage: 3,
      maxPositionUsd: '200',
      maxTotalUsd: '500',
      maxOpenPositions: 2,
      dailyLossUsd: 50,
      requireStopLoss: false,
    });
    expect(problems).toEqual([]);
    expect(rules).toMatchObject({
      markets: ['BTC', 'ETH'],
      dailyLossUsd: '50',
      maxLossPerTradeUsd: null,
      paused: false,
      // Not given: autopilot.
      autonomy: 'autopilot',
    });
    expect(checkRules({ ...rules, autonomy: 'ask' }).rules?.autonomy).toBe(
      'ask',
    );
    expect(
      checkRules({ ...rules, autonomy: 'yolo' }).problems.join(' '),
    ).toMatch(/autopilot/);
    expect(
      checkRules({ ...rules, maxPositionUsd: '600' }).problems.join(' '),
    ).toMatch(/more than all of them/);
  });
});
