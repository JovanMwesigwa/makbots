import { describe, expect, it } from 'vitest';
import { checkBet, checkRules, rulesInWords } from './prediction-rules.js';

const RULES = {
  maxBetUsd: 25,
  maxDailyUsd: 100,
  maxOpenUsd: 200,
  autonomy: 'autopilot' as const,
  paused: false,
};

describe('prediction rules', () => {
  it('takes complete, sensible rules', () => {
    const { rules, problems } = checkRules({
      maxBetUsd: '25',
      maxDailyUsd: 100,
      maxOpenUsd: 200,
      autonomy: 'ask',
    });
    expect(problems).toEqual([]);
    expect(rules).toEqual({ ...RULES, autonomy: 'ask' });
  });

  it('names every missing or contradictory rule', () => {
    expect(checkRules({ maxBetUsd: 10 }).problems).toHaveLength(2);
    expect(
      checkRules({ maxBetUsd: 50, maxDailyUsd: 20, maxOpenUsd: 30 }).problems,
    ).toEqual([
      "One bet can't be allowed more than a whole day of bets.",
      "One bet can't be allowed more than all open bets together.",
    ]);
    expect(
      checkRules({ maxBetUsd: -1, maxDailyUsd: 1, maxOpenUsd: 1 }).problems,
    ).toHaveLength(1);
  });

  it('lets a bet within the rules through', () => {
    expect(
      checkBet(RULES, { costUsd: 25, spentTodayUsd: 75, openUsd: 175 }),
    ).toEqual([]);
  });

  it('refuses a bet over a rule, saying what is left', () => {
    expect(
      checkBet(RULES, { costUsd: 30, spentTodayUsd: 80, openUsd: 0 }),
    ).toEqual([
      'The rules allow at most $25 a bet; this one is $30.',
      'The rules allow $100 of bets a day; $80 is already bet today, so at most $20 more.',
    ]);
    expect(
      checkBet(
        { ...RULES, paused: true },
        { costUsd: 1, spentTodayUsd: 0, openUsd: 0 },
      ),
    ).toHaveLength(1);
    expect(
      checkBet(null, { costUsd: 1, spentTodayUsd: 0, openUsd: 0 })[0],
    ).toMatch(/no betting rules/);
  });

  it('says the rules in words', () => {
    expect(rulesInWords(RULES)).toContain('At most $25 a bet');
  });
});
