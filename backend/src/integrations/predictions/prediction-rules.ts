/**
 * The rules a user sets for an agent's live prediction-market bets, and
 * checking a bet against them, in code: the most a bet, a day and all
 * open bets together may cost; whether bets go through on their own
 * (autopilot) or wait for approval (ask); paused.
 */

export const AUTONOMY = ['autopilot', 'ask'] as const;
export type Autonomy = (typeof AUTONOMY)[number];

/** The most any rule may allow, in USD: a ceiling on typos. */
export const RULES_CEILING_USD = 100_000;

export interface PredictionRulesData {
  maxBetUsd: number;
  maxDailyUsd: number;
  maxOpenUsd: number;
  autonomy: Autonomy;
  paused: boolean;
}

const usd = (n: number) =>
  `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/**
 * Rules as given (a card, a form): complete and sensible, or every
 * problem in words.
 */
export function checkRules(input: unknown): {
  rules?: PredictionRulesData;
  problems: string[];
} {
  const raw = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const amount = (key: string, label: string) => {
    const value = Number(raw[key]);
    if (raw[key] === undefined || raw[key] === '' || raw[key] === null) {
      problems.push(`Set ${label}.`);
      return 0;
    }
    if (!Number.isFinite(value) || value <= 0 || value > RULES_CEILING_USD) {
      problems.push(
        `${label[0].toUpperCase()}${label.slice(1)} is a dollar amount above $0 and at most ${usd(RULES_CEILING_USD)}.`,
      );
      return 0;
    }
    return Math.round(value * 100) / 100;
  };
  const maxBetUsd = amount('maxBetUsd', 'the most one bet may cost');
  const maxDailyUsd = amount('maxDailyUsd', 'the most a day of bets may cost');
  const maxOpenUsd = amount(
    'maxOpenUsd',
    'the most all open bets may have cost together',
  );
  if (maxBetUsd && maxDailyUsd && maxBetUsd > maxDailyUsd)
    problems.push("One bet can't be allowed more than a whole day of bets.");
  if (maxBetUsd && maxOpenUsd && maxBetUsd > maxOpenUsd)
    problems.push("One bet can't be allowed more than all open bets together.");
  const autonomy = raw.autonomy ?? 'autopilot';
  if (!AUTONOMY.includes(autonomy as Autonomy))
    problems.push('Autonomy is "autopilot" or "ask".');
  if (problems.length) return { problems };
  return {
    rules: {
      maxBetUsd,
      maxDailyUsd,
      maxOpenUsd,
      autonomy: autonomy as Autonomy,
      paused: raw.paused === true,
    },
    problems,
  };
}

/** The rules as a list for cards and the agent. */
export function rulesInWords(r: PredictionRulesData): string[] {
  return [
    `At most ${usd(r.maxBetUsd)} a bet`,
    `At most ${usd(r.maxDailyUsd)} of bets a day (UTC)`,
    `At most ${usd(r.maxOpenUsd)} in open bets`,
    r.autonomy === 'autopilot'
      ? 'Bets within these go through on their own'
      : 'Each bet waits for your approval',
    ...(r.paused ? ['Paused: no new bets'] : []),
  ];
}

/**
 * Whether a bet of `costUsd` fits, given what the agent's bets cost today
 * and its open live positions' cost: every rule it breaks, in words.
 */
export function checkBet(
  rules: PredictionRulesData | null,
  bet: { costUsd: number; spentTodayUsd: number; openUsd: number },
): string[] {
  if (!rules)
    return [
      'The user has set no betting rules for this agent yet: ask them to set them (polymarket_set_rules) before any real bet.',
    ];
  const problems: string[] = [];
  if (rules.paused)
    problems.push(
      'The user paused this agent’s bets: no new bets until they resume them.',
    );
  if (bet.costUsd > rules.maxBetUsd)
    problems.push(
      `The rules allow at most ${usd(rules.maxBetUsd)} a bet; this one is ${usd(bet.costUsd)}.`,
    );
  if (bet.spentTodayUsd + bet.costUsd > rules.maxDailyUsd)
    problems.push(
      `The rules allow ${usd(rules.maxDailyUsd)} of bets a day; ${usd(bet.spentTodayUsd)} is already bet today, so at most ${usd(Math.max(0, rules.maxDailyUsd - bet.spentTodayUsd))} more.`,
    );
  if (bet.openUsd + bet.costUsd > rules.maxOpenUsd)
    problems.push(
      `The rules allow ${usd(rules.maxOpenUsd)} in open bets; ${usd(bet.openUsd)} is open, so at most ${usd(Math.max(0, rules.maxOpenUsd - bet.openUsd))} more.`,
    );
  return problems;
}

/** A stored rules row as data. */
export function rulesOf(row: {
  maxBetUsd: string;
  maxDailyUsd: string;
  maxOpenUsd: string;
  autonomy: string;
  paused: boolean;
}): PredictionRulesData {
  return {
    maxBetUsd: Number(row.maxBetUsd),
    maxDailyUsd: Number(row.maxDailyUsd),
    maxOpenUsd: Number(row.maxOpenUsd),
    autonomy: row.autonomy === 'ask' ? 'ask' : 'autopilot',
    paused: row.paused,
  };
}
