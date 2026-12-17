import {
  isTimeZone,
  MAX_INTERVAL,
  type Timing,
} from '../schedules/schedule-timing.js';
import { FEED_TOKENS, type FeedToken, type Price } from './price-feeds.js';

/**
 * The playbooks catalog: ready-made strategies a user gives an agent. Each
 * is a fill-in sentence (its fields), a timetable from those, and a run:
 * deterministic code, never the model. Practice mode trades nothing; it
 * records what it would have done at real prices.
 */

/** A blank in the fill-in sentence. */
export interface PlaybookField {
  key: string;
  label: string;
  kind:
    | 'usd'
    | 'percent'
    | 'token'
    | 'tokens'
    | 'weekday'
    | 'time'
    | 'interval'
    /** A Hyperliquid market's name, e.g. "BTC" or "xyz:GOLD". */
    | 'market'
    /** A few words, e.g. a topic or a list of markets; may be empty. */
    | 'text'
    /** One of its options. */
    | 'choice'
    /** Some of its options (at least one). */
    | 'choices'
    /** Tags the user types, its options suggested (none: its blank words). */
    | 'tags';
  /** text: the most characters. */
  maxLength?: number;
  /** text: the words the sentence says when it's left empty, e.g. "the busiest markets". */
  blank?: string;
  /** choice(s): each option in words, e.g. { both: "perps and prediction markets" }. */
  optionLabels?: Record<string, string>;
  min?: number;
  max?: number;
  /** For tokens: the most that can be picked. */
  maxItems?: number;
  /** token(s): the tokens; interval: suggestions, in minutes (any whole number from min to max works). */
  options?: readonly (string | number)[];
  default: unknown;
}

/** What the catalog shows of a playbook. */
export interface PlaybookInfo {
  key: string;
  name: string;
  category: 'invest' | 'protect' | 'informed' | 'trade';
  risk: 'low' | 'medium';
  /** One line for the gallery. */
  summary: string;
  /** The fill-in sentence: `{amountUsd}` marks a field. */
  sentence: string;
  fields: PlaybookField[];
  /** The flow, as steps: when it runs, what it checks, what it does, then. */
  flow: { when: string; check: string; act: string; after: string };
  /** Its guard rails, in words. */
  limits: string[];
  /** What practice mode does instead of trading. */
  practice: string;
  /** Whether it trades (live mode will need the user's approval rules). */
  trades: boolean;
}

/** What a run did, to report. */
export interface RunResult {
  /** bought | alert | brief | skipped */
  kind: string;
  /** The message, as the agent's words. */
  text: string;
  /** The report card: a title, a tone and label/value lines. */
  card: {
    title: string;
    tone: 'good' | 'alert' | 'neutral';
    lines: { label: string; value: string }[];
  };
  /** Its new state. */
  state: Record<string, unknown>;
  /** Report it in the chat (a quiet check doesn't). */
  report: boolean;
  /** It has done its job (a safety net that went off): it pauses. */
  finished?: boolean;
}

export interface RunContext {
  settings: Record<string, unknown>;
  state: Record<string, unknown>;
  prices: Map<FeedToken, Price>;
  now: Date;
}

export interface PlaybookTemplate extends PlaybookInfo {
  /** Settings checked and completed from the defaults; throws a message for the user. */
  settle(input: Record<string, unknown>): Record<string, unknown>;
  /** Its timetable. */
  timing(settings: Record<string, unknown>, start: Date): Timing;
  /** The tokens a run needs prices for. */
  tokens(settings: Record<string, unknown>): FeedToken[];
  /**
   * It only tells prices, so it runs with the ones that could be read (and
   * says which couldn't); one that acts on them needs them all.
   */
  partial?: boolean;
  /** Its state when it starts (e.g. the price a safety net watches from). */
  begin(
    settings: Record<string, unknown>,
    price: (token: FeedToken) => Promise<number>,
  ): Promise<Record<string, unknown>>;
  run(ctx: RunContext): RunResult;
  /** Its name and sentence from its settings, when they aren't the catalog's (your own playbooks). */
  nameOf?(settings: Record<string, unknown>): string;
  sentenceOf?(settings: Record<string, unknown>): string;
}

export class SettingsProblem extends Error {}

export const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
/** How often a safety net looks at the price. */
export const WATCH_MINUTES = 15;

/** "$50", "$12.50", "$2,000": cents only when there are some, under $100. */
export const usd = (n: number) =>
  n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: n >= 100 || Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: n >= 100 ? 0 : 2,
  });
export const units = (n: number) =>
  n.toLocaleString('en-US', { maximumSignificantDigits: 4 });
export const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;

export function num(v: unknown, f: PlaybookField): number {
  const n = v === undefined ? (f.default as number) : Number(v);
  if (!Number.isFinite(n)) throw new SettingsProblem(`Enter ${f.label}.`);
  if (f.min !== undefined && n < f.min)
    throw new SettingsProblem(`${cap(f.label)} must be at least ${f.min}.`);
  if (f.max !== undefined && n > f.max)
    throw new SettingsProblem(`${cap(f.label)} can be at most ${f.max}.`);
  return f.kind === 'weekday' ? Math.trunc(n) : Math.round(n * 100) / 100;
}
function token(v: unknown, f: PlaybookField): FeedToken {
  const t = v === undefined ? f.default : v;
  if (!FEED_TOKENS.includes(t as FeedToken))
    throw new SettingsProblem(`Pick ${f.label}: ${FEED_TOKENS.join(', ')}.`);
  return t as FeedToken;
}
export function time(v: unknown, f: PlaybookField): string {
  const t = v === undefined ? f.default : v;
  if (typeof t !== 'string' || !TIME.test(t))
    throw new SettingsProblem('Pick a time like 08:00.');
  return t;
}
export function zone(v: unknown): string {
  if (typeof v !== 'string' || !isTimeZone(v))
    throw new SettingsProblem("That time zone isn't one we know.");
  return v;
}
export const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const field = (t: PlaybookInfo, key: string) =>
  t.fields.find((f) => f.key === key)!;

/** "2026-12" in the time zone: monthly budgets reset there. */
export function monthIn(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}`;
}

const weeklyBuy: PlaybookTemplate = {
  key: 'weekly_buy',
  name: 'Weekly buy',
  category: 'invest',
  risk: 'low',
  summary: 'Buy a fixed amount every week, whatever the price.',
  sentence:
    'Every {weekday} at {time}, buy {amountUsd} of {token}, up to {monthlyBudgetUsd} a month.',
  fields: [
    {
      key: 'weekday',
      label: 'the day',
      kind: 'weekday',
      min: 0,
      max: 6,
      default: 1,
    },
    { key: 'time', label: 'the time', kind: 'time', default: '09:00' },
    {
      key: 'amountUsd',
      label: 'the amount',
      kind: 'usd',
      min: 1,
      max: 10000,
      default: 25,
    },
    {
      key: 'token',
      label: 'the token',
      kind: 'token',
      options: FEED_TOKENS,
      default: 'ETH',
    },
    {
      key: 'monthlyBudgetUsd',
      label: 'the monthly budget',
      kind: 'usd',
      min: 1,
      max: 50000,
      default: 120,
    },
  ],
  flow: {
    when: 'Every week, on your day and time',
    check: 'This month’s buys stay within your budget',
    act: 'Buy your amount at the market price',
    after: 'Report what it bought and how the total is doing',
  },
  limits: [
    'Never more than your monthly budget',
    'One buy a week, at most',
    'Pause or stop it any time',
  ],
  practice:
    'Records a pretend buy at the real price each week, so you can see how it would have gone.',
  trades: true,
  settle(input) {
    const s = {
      weekday: num(input.weekday, field(this, 'weekday')),
      time: time(input.time, field(this, 'time')),
      amountUsd: num(input.amountUsd, field(this, 'amountUsd')),
      token: token(input.token, field(this, 'token')),
      monthlyBudgetUsd: num(
        input.monthlyBudgetUsd,
        field(this, 'monthlyBudgetUsd'),
      ),
      timeZone: zone(input.timeZone),
    };
    if (s.monthlyBudgetUsd < s.amountUsd)
      throw new SettingsProblem(
        'The monthly budget must cover at least one buy.',
      );
    return s;
  },
  timing: (s) => ({
    repeat: 'weekly',
    days: [s.weekday as number],
    time: s.time as string,
    timeZone: s.timeZone as string,
  }),
  tokens: (s) => [s.token as FeedToken],
  begin: async () => ({
    units: 0,
    costUsd: 0,
    buys: 0,
    month: null,
    spentUsd: 0,
  }),
  run({ settings, state, prices, now }) {
    const t = settings.token as FeedToken;
    const amount = settings.amountUsd as number;
    const budget = settings.monthlyBudgetUsd as number;
    const price = prices.get(t)!.usd;
    const month = monthIn(now, settings.timeZone as string);
    const spent = state.month === month ? (state.spentUsd as number) : 0;
    const held = state.units as number;
    const cost = state.costUsd as number;
    if (spent + amount > budget + 1e-9) {
      return {
        kind: 'skipped',
        text: `Skipped this week's ${t} buy: it would go over your ${usd(budget)} monthly budget (${usd(spent)} spent this month).`,
        card: {
          title: `Weekly buy skipped`,
          tone: 'neutral',
          lines: [
            {
              label: 'Spent this month',
              value: `${usd(spent)} of ${usd(budget)}`,
            },
            { label: `${t} price`, value: usd(price) },
          ],
        },
        state: { ...state, month, spentUsd: spent },
        report: true,
      };
    }
    const bought = amount / price;
    const nowUnits = held + bought;
    const nowCost = cost + amount;
    const worth = nowUnits * price;
    const change = ((worth - nowCost) / nowCost) * 100;
    return {
      kind: 'bought',
      text: `Practice: bought ${units(bought)} ${t} for ${usd(amount)} at ${usd(price)}. You'd now hold ${units(nowUnits)} ${t}, worth ${usd(worth)} (${pct(change)} on ${usd(nowCost)} put in).`,
      card: {
        title: `Bought ${units(bought)} ${t}`,
        tone: 'good',
        lines: [
          { label: 'Paid', value: `${usd(amount)} at ${usd(price)}` },
          { label: 'Holding', value: `${units(nowUnits)} ${t}` },
          { label: 'Worth', value: `${usd(worth)} (${pct(change)})` },
          {
            label: 'This month',
            value: `${usd(spent + amount)} of ${usd(budget)}`,
          },
        ],
      },
      state: {
        units: nowUnits,
        costUsd: nowCost,
        buys: (state.buys as number) + 1,
        month,
        spentUsd: spent + amount,
      },
      report: true,
    };
  },
};

const safetyNet: PlaybookTemplate = {
  key: 'safety_net',
  name: 'Safety net',
  category: 'protect',
  risk: 'low',
  summary: 'Get out if a token falls too far from where you started.',
  sentence: 'If {token} falls {dropPercent} below today’s price, sell it all.',
  fields: [
    {
      key: 'token',
      label: 'the token',
      kind: 'token',
      options: FEED_TOKENS,
      default: 'ETH',
    },
    {
      key: 'dropPercent',
      label: 'the drop',
      kind: 'percent',
      min: 1,
      max: 50,
      default: 15,
    },
  ],
  flow: {
    when: `Every ${WATCH_MINUTES} minutes`,
    check: 'Whether the price has fallen past your line',
    act: 'Sell it all, once',
    after: 'Tell you what happened, and stop',
  },
  limits: [
    'Acts once, then stops',
    'Uses Chainlink’s price, not one exchange’s',
    'Stays quiet until the line is crossed',
  ],
  practice:
    'Watches the real price and tells you when it would have sold, without selling.',
  trades: true,
  settle(input) {
    return {
      token: token(input.token, field(this, 'token')),
      dropPercent: num(input.dropPercent, field(this, 'dropPercent')),
      timeZone: input.timeZone === undefined ? 'UTC' : zone(input.timeZone),
    };
  },
  timing: (_s, start) => ({
    repeat: 'interval',
    everyMinutes: WATCH_MINUTES,
    runAt: start,
    timeZone: 'UTC',
  }),
  tokens: (s) => [s.token as FeedToken],
  begin: async (s, price) => ({
    fromPrice: await price(s.token as FeedToken),
  }),
  run({ settings, state, prices }) {
    const t = settings.token as FeedToken;
    const drop = settings.dropPercent as number;
    const from = state.fromPrice as number;
    const line = from * (1 - drop / 100);
    const price = prices.get(t)!.usd;
    const change = ((price - from) / from) * 100;
    if (price > line)
      return {
        kind: 'checked',
        text: '',
        card: { title: '', tone: 'neutral', lines: [] },
        state: { ...state, lastPrice: price },
        report: false,
      };
    return {
      kind: 'alert',
      text: `Practice: ${t} fell to ${usd(price)}, ${pct(change)} from ${usd(from)}, past your ${drop}% line at ${usd(line)}. Live, I'd have sold it all now. This safety net has done its job and stopped; resume it to watch from today's price.`,
      card: {
        title: `${t} crossed your line`,
        tone: 'alert',
        lines: [
          { label: 'Price now', value: `${usd(price)} (${pct(change)})` },
          { label: 'Your line', value: `${usd(line)} (−${drop}%)` },
          { label: 'Would have', value: 'Sold it all' },
        ],
      },
      state: {
        ...state,
        lastPrice: price,
        triggeredAt: new Date().toISOString(),
      },
      report: true,
      finished: true,
    };
  },
};

const morningBrief: PlaybookTemplate = {
  key: 'morning_brief',
  name: 'Morning brief',
  category: 'informed',
  risk: 'low',
  summary: 'Prices first thing, and a flag when something moved a lot.',
  sentence:
    'Every day at {time}, tell me how {tokens} are doing, and flag moves over {moveAlertPercent}.',
  fields: [
    { key: 'time', label: 'the time', kind: 'time', default: '08:00' },
    {
      key: 'tokens',
      label: 'the tokens',
      kind: 'tokens',
      options: FEED_TOKENS,
      maxItems: FEED_TOKENS.length,
      default: ['ETH', 'BTC'],
    },
    {
      key: 'moveAlertPercent',
      label: 'the move to flag',
      kind: 'percent',
      min: 1,
      max: 50,
      default: 5,
    },
  ],
  flow: {
    when: 'Every morning, at your time',
    check: 'Each price, and how far it moved since yesterday',
    act: 'Write you a short brief',
    after: 'Flag any big move',
  },
  limits: ['Reads prices only', 'Never trades'],
  practice: 'Nothing to practise: it only reads prices.',
  trades: false,
  settle(input) {
    const f = field(this, 'tokens');
    const list = input.tokens === undefined ? f.default : input.tokens;
    if (
      !Array.isArray(list) ||
      !list.length ||
      list.some((t) => !FEED_TOKENS.includes(t as FeedToken))
    )
      throw new SettingsProblem(`Pick tokens from ${FEED_TOKENS.join(', ')}.`);
    return {
      time: time(input.time, field(this, 'time')),
      tokens: [...new Set(list as FeedToken[])],
      moveAlertPercent: num(
        input.moveAlertPercent,
        field(this, 'moveAlertPercent'),
      ),
      timeZone: zone(input.timeZone),
    };
  },
  timing: (s) => ({
    repeat: 'daily',
    time: s.time as string,
    timeZone: s.timeZone as string,
  }),
  tokens: (s) => s.tokens as FeedToken[],
  partial: true,
  begin: async () => ({ last: {} }),
  run({ settings, state, prices }) {
    const flag = settings.moveAlertPercent as number;
    const last = (state.last ?? {}) as Record<string, number>;
    const lines: { label: string; value: string }[] = [];
    const big: string[] = [];
    const said: string[] = [];
    const { read, unread } = split(settings.tokens as FeedToken[], prices);
    for (const t of read) {
      const p = prices.get(t)!.usd;
      const before = last[t];
      const move = before ? ((p - before) / before) * 100 : null;
      if (move !== null && Math.abs(move) >= flag)
        big.push(`${t} ${pct(move)}`);
      lines.push({
        label: t,
        value: move === null ? usd(p) : `${usd(p)} (${pct(move)})`,
      });
      said.push(
        move === null ? `${t} ${usd(p)}` : `${t} ${usd(p)} (${pct(move)})`,
      );
    }
    return {
      kind: 'brief',
      text:
        `Good morning. ${said.join(', ')}` +
        (Object.keys(last).length ? ' since yesterday.' : '.') +
        (big.length ? ` Big moves: ${big.join(', ')}.` : '') +
        unreadWords(unread),
      card: {
        title: big.length ? 'Morning brief: big moves' : 'Morning brief',
        tone: big.length ? 'alert' : 'neutral',
        lines: [...lines, ...unreadLines(unread)],
      },
      state: { last: { ...last, ...lastOf(prices) } },
      report: true,
    };
  },
};

/** "5 minutes", "hour", "4 hours", "day": an interval as words after "every". */
export function everyWords(minutes: number): string {
  if (minutes % 1440 === 0)
    return minutes === 1440 ? 'day' : `${minutes / 1440} days`;
  if (minutes % 60 === 0)
    return minutes === 60 ? 'hour' : `${minutes / 60} hours`;
  return `${minutes} minutes`;
}

/** The shortest interval anything runs at, in minutes: prices change slower than this matters. */
export const MIN_EVERY = 5;

/** Any whole number of minutes, from 5 to a week; throws a message for the user. */
export function everyOf(value: unknown): number {
  const every = Number(value);
  if (!Number.isInteger(every) || every < MIN_EVERY || every > MAX_INTERVAL)
    throw new SettingsProblem(
      `Pick how often in whole minutes, from every ${MIN_EVERY} minutes to once a week.`,
    );
  return every;
}

const priceCheck: PlaybookTemplate = {
  key: 'price_check',
  name: 'Price check',
  category: 'informed',
  risk: 'low',
  summary: 'Prices every few minutes or hours, and how far they moved.',
  sentence: 'Every {everyMinutes}, tell me the price of {tokens}.',
  fields: [
    {
      key: 'everyMinutes',
      label: 'how often',
      kind: 'interval',
      min: MIN_EVERY,
      max: MAX_INTERVAL,
      options: [5, 10, 15, 30, 60, 240],
      default: 15,
    },
    {
      key: 'tokens',
      label: 'the tokens',
      kind: 'tokens',
      options: FEED_TOKENS,
      maxItems: FEED_TOKENS.length,
      default: ['ETH', 'BTC'],
    },
  ],
  flow: {
    when: 'Every few minutes or hours, as you pick',
    check: 'Each price, and how far it moved since the last check',
    act: 'Tell you in its chat',
    after: 'Keep going until you pause it',
  },
  limits: ['Reads prices only', 'Never trades'],
  practice: 'Nothing to practise: it only reads prices.',
  trades: false,
  settle(input) {
    const every =
      input.everyMinutes === undefined ? 15 : everyOf(input.everyMinutes);
    const f = field(this, 'tokens');
    const list = input.tokens === undefined ? f.default : input.tokens;
    if (
      !Array.isArray(list) ||
      !list.length ||
      list.some((t) => !FEED_TOKENS.includes(t as FeedToken))
    )
      throw new SettingsProblem(`Pick tokens from ${FEED_TOKENS.join(', ')}.`);
    return {
      everyMinutes: every,
      tokens: [...new Set(list as FeedToken[])],
      timeZone: input.timeZone === undefined ? 'UTC' : zone(input.timeZone),
    };
  },
  timing: (s, start) => ({
    repeat: 'interval',
    everyMinutes: s.everyMinutes as number,
    runAt: start,
    timeZone: 'UTC',
  }),
  tokens: (s) => s.tokens as FeedToken[],
  partial: true,
  begin: async () => ({ last: {} }),
  run({ settings, state, prices }) {
    const last = (state.last ?? {}) as Record<string, number>;
    const lines: { label: string; value: string }[] = [];
    const said: string[] = [];
    const { read, unread } = split(settings.tokens as FeedToken[], prices);
    for (const t of read) {
      const p = prices.get(t)!.usd;
      const before = last[t];
      const move = before ? ((p - before) / before) * 100 : null;
      const words = move === null ? usd(p) : `${usd(p)} (${pct(move)})`;
      lines.push({ label: t, value: words });
      said.push(`${t} ${words}`);
    }
    return {
      kind: 'brief',
      text:
        `${said.join(', ')}` +
        (Object.keys(last).length ? ' since the last check.' : '.') +
        unreadWords(unread),
      card: {
        title: 'Price check',
        tone: 'neutral',
        lines: [...lines, ...unreadLines(unread)],
      },
      // A price it couldn't read keeps the last one, to compare with next time.
      state: { last: { ...last, ...lastOf(prices) } },
      report: true,
    };
  },
};

/** The tokens whose prices were read, and those that couldn't be. */
function split(tokens: FeedToken[], prices: Map<FeedToken, Price>) {
  return {
    read: tokens.filter((t) => prices.has(t)),
    unread: tokens.filter((t) => !prices.has(t)),
  };
}

const lastOf = (prices: Map<FeedToken, Price>) =>
  Object.fromEntries([...prices].map(([t, p]) => [t, p.usd]));

/** "ETH and SOL", for the prices that couldn't be read. */
export const andList = (items: string[]) =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

const unreadWords = (unread: FeedToken[]) =>
  unread.length
    ? ` I couldn't read the ${andList(unread)} price${unread.length > 1 ? 's' : ''} just now.`
    : '';

const unreadLines = (unread: FeedToken[]) =>
  unread.map((t) => ({ label: t, value: "Couldn't read it" }));

export const PLAYBOOK_TEMPLATES: readonly PlaybookTemplate[] = [
  weeklyBuy,
  safetyNet,
  morningBrief,
  priceCheck,
];

/** The sentence with the settings in it, e.g. "Every Monday at 09:00, buy $25 of ETH…". */
export function describe(
  t: PlaybookInfo,
  settings: Record<string, unknown>,
): string {
  return t.sentence.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const f = t.fields.find((x) => x.key === key);
    const v = settings[key];
    if (!f) return String(v);
    switch (f.kind) {
      case 'usd':
        return usd(v as number);
      case 'percent':
        return `${v as number}%`;
      case 'weekday':
        return WEEKDAYS[v as number];
      case 'interval':
        return everyWords(v as number);
      case 'tokens':
        return (v as string[]).join(' and ');
      case 'text':
        return (v as string) || (f.blank ?? '');
      case 'choice':
        return f.optionLabels?.[v as string] ?? String(v);
      case 'tags':
        return (v as string[]).length
          ? andList(v as string[])
          : (f.blank ?? '');
      case 'choices':
        return andList((v as string[]).map((o) => f.optionLabels?.[o] ?? o));
      default:
        return String(v);
    }
  });
}
