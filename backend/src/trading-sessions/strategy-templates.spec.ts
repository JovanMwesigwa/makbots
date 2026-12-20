import {
  MAX_BRIEF_LENGTH,
  MAX_BUDGET_USD,
  MAX_SESSION_HOURS,
  MIN_BUDGET_USD,
  MIN_ORDER_USD,
  MIN_SESSION_MINUTES,
  rulesProblems,
  SESSION_ROLES,
} from './session-book.js';
import { STRATEGY_TEMPLATES } from './strategy-templates.js';

describe('STRATEGY_TEMPLATES', () => {
  it('have unique keys', () => {
    const keys = STRATEGY_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(STRATEGY_TEMPLATES.map((t) => [t.key, t] as const))(
    '%s starts as a session would accept it',
    (_key, t) => {
      expect(rulesProblems(t.rules)).toEqual([]);
      expect(t.rules.markets.length).toBeGreaterThan(0);
      expect(t.budgetUsd).toBeGreaterThanOrEqual(MIN_BUDGET_USD);
      expect(t.budgetUsd).toBeLessThanOrEqual(MAX_BUDGET_USD);
      expect(t.minutes).toBeGreaterThanOrEqual(MIN_SESSION_MINUTES);
      expect(t.minutes).toBeLessThanOrEqual(MAX_SESSION_HOURS * 60);
      // Its biggest trade clears Hyperliquid's smallest order.
      const biggest =
        ((t.budgetUsd * t.rules.maxTradePercent) / 100) * t.rules.maxLeverage;
      expect(biggest).toBeGreaterThanOrEqual(MIN_ORDER_USD);
      for (const [role, brief] of Object.entries(t.briefs)) {
        expect(SESSION_ROLES).toContain(role);
        expect(brief.length).toBeLessThanOrEqual(MAX_BRIEF_LENGTH);
      }
      expect(t.briefs.trader).toBeTruthy();
    },
  );
});
