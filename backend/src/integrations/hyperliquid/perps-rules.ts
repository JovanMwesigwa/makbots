/**
 * The user's rules for an agent's perpetuals trading, checked in code: what
 * they allow, and every way a position asked for breaks them, in words.
 * Nothing here has a default but autonomy (autopilot): the user sets each
 * one (PerpsRules).
 */

export const SIDES = ['both', 'long', 'short'] as const;
export const MARGIN_MODES = ['cross', 'isolated'] as const;
/**
 * autopilot: the agent opens positions and starts strategies within the
 * rules on its own; ask: each one waits for the user's approval.
 */
export const AUTONOMY = ['autopilot', 'ask'] as const;
export type Autonomy = (typeof AUTONOMY)[number];

export interface PerpsRulesData {
  markets: string[];
  sides: (typeof SIDES)[number];
  marginMode: (typeof MARGIN_MODES)[number];
  maxLeverage: number;
  maxPositionUsd: string;
  maxTotalUsd: string;
  maxOpenPositions: number;
  dailyLossUsd: string;
  requireStopLoss: boolean;
  maxLossPerTradeUsd: string | null;
  strategy: string | null;
  paused: boolean;
  autonomy: Autonomy;
}

/** A position the agent asks to open (or add to), priced. */
export interface PositionAsk {
  market: string;
  isLong: boolean;
  /** In the market's units, and what it's worth at `entryPx`. */
  size: number;
  entryPx: number;
  leverage: number;
  marginMode: 'cross' | 'isolated';
  stopLoss?: number;
  takeProfit?: number;
}

/** The account as the rules need it: its positions now, and the day's realised result. */
export interface AccountNow {
  positions: { market: string; isLong: boolean; valueUsd: number }[];
  /** Realised profit or loss since 00:00 UTC, fees included (negative: a loss). */
  todayPnlUsd: number;
}

const sameMarket = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/** The market as the rules name it, if they allow it. */
export const allowedMarket = (rules: PerpsRulesData, market: string) =>
  rules.markets.find((m) => sameMarket(m, market));

/** Every rule the position breaks, in words for the agent and the user. */
export function ruleProblems(
  rules: PerpsRulesData,
  ask: PositionAsk,
  account: AccountNow,
): string[] {
  const problems: string[] = [];
  const value = ask.size * ask.entryPx;
  const side = ask.isLong ? 'long' : 'short';

  if (rules.paused)
    problems.push('Trading is paused: the user paused new positions.');
  if (!allowedMarket(rules, ask.market))
    problems.push(
      `${ask.market} isn't one of the markets the user allows (${rules.markets.join(', ')}).`,
    );
  if (rules.sides !== 'both' && rules.sides !== side)
    problems.push(`The user allows only ${rules.sides} positions.`);
  if (ask.leverage > rules.maxLeverage)
    problems.push(
      `${ask.leverage}x leverage is over the user's limit of ${rules.maxLeverage}x.`,
    );
  if (ask.marginMode !== rules.marginMode)
    problems.push(`The user trades with ${rules.marginMode} margin only.`);

  const here = account.positions.find((p) => sameMarket(p.market, ask.market));
  if (here && here.isLong !== ask.isLong)
    problems.push(
      `There's already a ${here.isLong ? 'long' : 'short'} on ${ask.market}: close it before opening a ${side}.`,
    );
  const after = (here?.valueUsd ?? 0) + value;
  const maxPosition = Number(rules.maxPositionUsd);
  if (after > maxPosition)
    problems.push(
      `That makes the ${ask.market} position worth $${after.toFixed(2)}, over the user's limit of $${rules.maxPositionUsd} a position.`,
    );
  const total = account.positions.reduce((sum, p) => sum + p.valueUsd, 0);
  if (total + value > Number(rules.maxTotalUsd))
    problems.push(
      `All positions together would be worth $${(total + value).toFixed(2)}, over the user's limit of $${rules.maxTotalUsd}.`,
    );
  if (!here && account.positions.length >= rules.maxOpenPositions)
    problems.push(
      `There are already ${account.positions.length} open positions, the user's limit.`,
    );
  if (-account.todayPnlUsd >= Number(rules.dailyLossUsd))
    problems.push(
      `Today's realised loss ($${(-account.todayPnlUsd).toFixed(2)}) has reached the user's daily limit of $${rules.dailyLossUsd}: no new positions until tomorrow (UTC).`,
    );

  if (ask.stopLoss === undefined) {
    if (rules.requireStopLoss || rules.maxLossPerTradeUsd)
      problems.push('The user requires a stop loss on every position.');
  } else {
    const lossAtStop = Math.abs(ask.entryPx - ask.stopLoss) * ask.size;
    if (
      rules.maxLossPerTradeUsd &&
      lossAtStop > Number(rules.maxLossPerTradeUsd)
    )
      problems.push(
        `At its stop loss it would lose about $${lossAtStop.toFixed(2)}, over the user's limit of $${rules.maxLossPerTradeUsd} a trade.`,
      );
  }
  return problems;
}

/** Whether TP/SL prices are on the right side of the price for the position: what's wrong, in words. */
export function triggerProblems(
  isLong: boolean,
  price: number,
  stopLoss?: number,
  takeProfit?: number,
): string[] {
  const problems: string[] = [];
  const side = isLong ? 'long' : 'short';
  if (
    stopLoss !== undefined &&
    (isLong ? stopLoss >= price : stopLoss <= price)
  )
    problems.push(
      `A ${side}'s stop loss must be ${isLong ? 'below' : 'above'} the price (${price}).`,
    );
  if (
    takeProfit !== undefined &&
    (isLong ? takeProfit <= price : takeProfit >= price)
  )
    problems.push(
      `A ${side}'s take profit must be ${isLong ? 'above' : 'below'} the price (${price}).`,
    );
  return problems;
}

/** The rules in words, one per line: for the agent, and the approval card. */
export function rulesInWords(rules: PerpsRulesData): string[] {
  return [
    `Markets: ${rules.markets.join(', ')}`,
    `Sides: ${rules.sides === 'both' ? 'long and short' : `${rules.sides} only`}`,
    `Margin: ${rules.marginMode}`,
    `Leverage: up to ${rules.maxLeverage}x`,
    `A position: worth up to $${rules.maxPositionUsd}`,
    `All positions: worth up to $${rules.maxTotalUsd}, at most ${rules.maxOpenPositions} open`,
    `Daily loss: stop opening positions after losing $${rules.dailyLossUsd} in a day (UTC)`,
    `Stop loss: ${rules.requireStopLoss ? 'required on every position' : 'optional'}`,
    ...(rules.maxLossPerTradeUsd
      ? [`A trade: lose at most $${rules.maxLossPerTradeUsd} at its stop loss`]
      : []),
    ...(rules.strategy ? [`Strategy: ${rules.strategy}`] : []),
    rules.autonomy === 'ask'
      ? 'Autonomy: ask first (every new position and strategy waits for approval)'
      : 'Autonomy: autopilot (opens positions and starts strategies within these rules on its own)',
    ...(rules.paused ? ['Paused: no new positions'] : []),
  ];
}

const USD = /^\d+(\.\d{1,2})?$/;

/** Rules as given (by the agent's proposal or the app), checked: every field the user must set, or what's wrong. */
export function checkRules(input: {
  markets?: unknown;
  sides?: unknown;
  marginMode?: unknown;
  maxLeverage?: unknown;
  maxPositionUsd?: unknown;
  maxTotalUsd?: unknown;
  maxOpenPositions?: unknown;
  dailyLossUsd?: unknown;
  requireStopLoss?: unknown;
  maxLossPerTradeUsd?: unknown;
  strategy?: unknown;
  paused?: unknown;
  autonomy?: unknown;
}): { rules?: PerpsRulesData; problems: string[] } {
  const problems: string[] = [];
  const markets = Array.isArray(input.markets)
    ? [...new Set(input.markets.map((m) => String(m).trim()).filter(Boolean))]
    : [];
  if (!markets.length) problems.push('Name at least one market.');
  if (markets.length > 50) problems.push('At most 50 markets.');
  if (!SIDES.includes(input.sides as never))
    problems.push('Sides must be "both", "long" or "short".');
  if (!MARGIN_MODES.includes(input.marginMode as never))
    problems.push('Margin must be "cross" or "isolated".');
  if (
    input.autonomy !== undefined &&
    input.autonomy !== null &&
    !AUTONOMY.includes(input.autonomy as never)
  )
    problems.push('Autonomy must be "autopilot" or "ask".');
  const lev = Number(input.maxLeverage);
  if (!Number.isInteger(lev) || lev < 1 || lev > 100)
    problems.push('Most leverage must be a whole number from 1 to 100.');
  const money = (value: unknown, what: string) => {
    const text = typeof value === 'number' ? String(value) : value;
    if (
      typeof text !== 'string' ||
      !USD.test(text.trim()) ||
      !(Number(text) > 0)
    ) {
      problems.push(`${what} must be an amount in USD above 0, e.g. "500".`);
      return '';
    }
    return text.trim();
  };
  const maxPositionUsd = money(
    input.maxPositionUsd,
    'The most a position is worth',
  );
  const maxTotalUsd = money(
    input.maxTotalUsd,
    'The most all positions are worth',
  );
  const dailyLossUsd = money(input.dailyLossUsd, 'The daily loss limit');
  const maxLossPerTradeUsd =
    input.maxLossPerTradeUsd === undefined ||
    input.maxLossPerTradeUsd === null ||
    input.maxLossPerTradeUsd === ''
      ? null
      : money(input.maxLossPerTradeUsd, 'The most to lose a trade');
  const open = Number(input.maxOpenPositions);
  if (!Number.isInteger(open) || open < 1 || open > 50)
    problems.push('Open positions must be a whole number from 1 to 50.');
  if (typeof input.requireStopLoss !== 'boolean')
    problems.push(
      'Say whether every position needs a stop loss (true or false).',
    );
  if (
    maxPositionUsd &&
    maxTotalUsd &&
    Number(maxPositionUsd) > Number(maxTotalUsd)
  )
    problems.push(
      'A position can’t be allowed to be worth more than all of them together.',
    );
  const strategy =
    typeof input.strategy === 'string' && input.strategy.trim()
      ? input.strategy.trim().slice(0, 2000)
      : null;
  if (problems.length) return { problems };
  return {
    problems,
    rules: {
      markets,
      sides: input.sides as PerpsRulesData['sides'],
      marginMode: input.marginMode as PerpsRulesData['marginMode'],
      maxLeverage: lev,
      maxPositionUsd,
      maxTotalUsd,
      maxOpenPositions: open,
      dailyLossUsd,
      requireStopLoss: input.requireStopLoss as boolean,
      maxLossPerTradeUsd: maxLossPerTradeUsd || null,
      strategy,
      paused: input.paused === true,
      autonomy: input.autonomy === 'ask' ? 'ask' : 'autopilot',
    },
  };
}

/** Rules as far as the agent has them from the user: each field it gave in a valid form, for the user to complete on the card. */
export type RulesDraft = Partial<Omit<PerpsRulesData, 'paused'>>;

/** The rules every set needs, by field, in words: for "still to fill in". */
export const RULE_NAMES: Record<keyof RulesDraft, string> = {
  markets: 'markets',
  sides: 'long/short',
  marginMode: 'margin mode',
  maxLeverage: 'most leverage',
  maxPositionUsd: 'most a position is worth',
  maxTotalUsd: 'most all positions are worth',
  maxOpenPositions: 'most open positions',
  dailyLossUsd: 'daily loss limit',
  requireStopLoss: 'whether a stop loss is required',
  maxLossPerTradeUsd: 'most to lose a trade (optional)',
  strategy: 'strategy (optional)',
  autonomy: 'autopilot or ask first',
};

/** What the agent gave, keeping only fields in a valid form (the rest are the user's to fill in). */
export function draftRules(input: Parameters<typeof checkRules>[0]): {
  draft: RulesDraft;
  missing: (keyof RulesDraft)[];
} {
  const draft: RulesDraft = {};
  const markets = Array.isArray(input.markets)
    ? [...new Set(input.markets.map((m) => String(m).trim()).filter(Boolean))]
    : [];
  if (markets.length) draft.markets = markets.slice(0, 50);
  if (SIDES.includes(input.sides as never))
    draft.sides = input.sides as RulesDraft['sides'];
  if (MARGIN_MODES.includes(input.marginMode as never))
    draft.marginMode = input.marginMode as RulesDraft['marginMode'];
  const whole = (value: unknown, most: number) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= most ? n : undefined;
  };
  const money = (value: unknown) => {
    const text =
      typeof value === 'number'
        ? String(value)
        : typeof value === 'string'
          ? value.trim()
          : '';
    return USD.test(text) && Number(text) > 0 ? text : undefined;
  };
  const lev = whole(input.maxLeverage, 100);
  if (lev) draft.maxLeverage = lev;
  const open = whole(input.maxOpenPositions, 50);
  if (open) draft.maxOpenPositions = open;
  const position = money(input.maxPositionUsd);
  if (position) draft.maxPositionUsd = position;
  const total = money(input.maxTotalUsd);
  if (total) draft.maxTotalUsd = total;
  const daily = money(input.dailyLossUsd);
  if (daily) draft.dailyLossUsd = daily;
  const perTrade = money(input.maxLossPerTradeUsd);
  if (perTrade) draft.maxLossPerTradeUsd = perTrade;
  if (typeof input.requireStopLoss === 'boolean')
    draft.requireStopLoss = input.requireStopLoss;
  if (typeof input.strategy === 'string' && input.strategy.trim())
    draft.strategy = input.strategy.trim().slice(0, 2000);
  if (AUTONOMY.includes(input.autonomy as never))
    draft.autonomy = input.autonomy as Autonomy;
  const required: (keyof RulesDraft)[] = [
    'markets',
    'sides',
    'marginMode',
    'maxLeverage',
    'maxPositionUsd',
    'maxTotalUsd',
    'maxOpenPositions',
    'dailyLossUsd',
    'requireStopLoss',
  ];
  return { draft, missing: required.filter((k) => draft[k] === undefined) };
}
