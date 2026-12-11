import { type Timing } from '../schedules/schedule-timing.js';
import {
  everyOf,
  monthIn,
  pct,
  SettingsProblem,
  TIME,
  units,
  usd,
  WATCH_MINUTES,
  WEEKDAYS,
  zone,
  type PlaybookInfo,
  type PlaybookTemplate,
  type RunResult,
} from './playbook-templates.js';
import { FEED_TOKENS, type FeedToken } from './price-feeds.js';

/**
 * Your own playbooks: built from the same blocks as the catalog's, in the
 * app's builder. When (a timetable, or a price move) → only if (price
 * conditions) → do (buy, sell, or just tell me) → then (keep going, or stop
 * after the first time), with an optional monthly budget for buys. Run by
 * this code, never the model; in practice, trades are pretend.
 */

export type Trigger =
  | {
      kind: 'schedule';
      repeat: 'daily' | 'weekly' | 'monthly' | 'interval';
      time?: string;
      /** weekly: 0 (Sunday) to 6. */
      days?: number[];
      dayOfMonth?: number;
      /** interval: every how many minutes, from 5 to a week. */
      everyMinutes?: number;
    }
  | {
      kind: 'price';
      token: FeedToken;
      /** below/above a price; falls/rises a percentage from when it starts. */
      move: 'below' | 'above' | 'falls' | 'rises';
      value: number;
    };

export interface Condition {
  token: FeedToken;
  op: 'below' | 'above';
  usd: number;
}

export type Action =
  | { kind: 'buy'; token: FeedToken; amountUsd: number }
  | { kind: 'sell'; token: FeedToken; percent: number }
  | { kind: 'alert'; note?: string };

export interface CustomDefinition {
  trigger: Trigger;
  conditions: Condition[];
  action: Action;
  /** Buys: the most it spends in a calendar month (in timeZone). */
  monthlyBudgetUsd: number | null;
  after: 'keep' | 'stop';
  timeZone: string;
}

export const MAX_CONDITIONS = 3;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function tokenOf(v: unknown, what: string): FeedToken {
  if (!FEED_TOKENS.includes(v as FeedToken))
    throw new SettingsProblem(`Pick ${what}: ${FEED_TOKENS.join(', ')}.`);
  return v as FeedToken;
}
function numberOf(v: unknown, what: string, min: number, max: number): number {
  const n = Number(v);
  if (v === '' || v === null || !Number.isFinite(n))
    throw new SettingsProblem(`Enter ${what}.`);
  if (n < min || n > max)
    throw new SettingsProblem(
      `${what[0].toUpperCase()}${what.slice(1)} must be from ${min} to ${max}.`,
    );
  return Math.round(n * 100) / 100;
}

/** A definition as sent, checked; throws a message for the user. */
export function settleDefinition(input: unknown): CustomDefinition {
  if (!isObject(input)) throw new SettingsProblem('Describe the playbook.');
  const t = input.trigger;
  if (!isObject(t)) throw new SettingsProblem('Pick when it runs.');
  let trigger: Trigger;
  if (t.kind === 'schedule') {
    const repeat = t.repeat;
    if (!['daily', 'weekly', 'monthly', 'interval'].includes(repeat as string))
      throw new SettingsProblem('Pick how often it runs.');
    if (repeat === 'interval') {
      trigger = {
        kind: 'schedule',
        repeat,
        everyMinutes: everyOf(t.everyMinutes),
      };
    } else {
      if (typeof t.time !== 'string' || !TIME.test(t.time))
        throw new SettingsProblem('Pick a time like 08:00.');
      trigger = { kind: 'schedule', repeat: repeat as 'daily', time: t.time };
      if (repeat === 'weekly') {
        const days = Array.isArray(t.days) ? t.days : [];
        if (
          !days.length ||
          days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
        )
          throw new SettingsProblem('Pick the days it runs.');
        trigger.days = [...new Set(days as number[])].sort((x, y) => x - y);
      }
      if (repeat === 'monthly')
        trigger.dayOfMonth = Math.trunc(
          numberOf(t.dayOfMonth, 'the day of the month', 1, 28),
        );
    }
  } else if (t.kind === 'price') {
    const move = t.move as string;
    if (!['below', 'above', 'falls', 'rises'].includes(move))
      throw new SettingsProblem('Pick which price move starts it.');
    trigger = {
      kind: 'price',
      token: tokenOf(t.token, 'the token it watches'),
      move: move as 'below',
      value:
        move === 'below' || move === 'above'
          ? numberOf(t.value, 'the price', 0.01, 10_000_000)
          : numberOf(t.value, 'the percentage', 1, 90),
    };
  } else throw new SettingsProblem('Pick when it runs.');

  const raw = Array.isArray(input.conditions) ? input.conditions : [];
  if (raw.length > MAX_CONDITIONS)
    throw new SettingsProblem(`Up to ${MAX_CONDITIONS} conditions.`);
  const conditions = raw.map((c): Condition => {
    if (!isObject(c) || (c.op !== 'below' && c.op !== 'above'))
      throw new SettingsProblem('Finish the condition, or remove it.');
    return {
      token: tokenOf(c.token, "the condition's token"),
      op: c.op,
      usd: numberOf(c.usd, "the condition's price", 0.01, 10_000_000),
    };
  });

  const a = input.action;
  if (!isObject(a)) throw new SettingsProblem('Pick what it does.');
  let action: Action;
  if (a.kind === 'buy')
    action = {
      kind: 'buy',
      token: tokenOf(a.token, 'the token to buy'),
      amountUsd: numberOf(a.amountUsd, 'the amount', 1, 10_000),
    };
  else if (a.kind === 'sell')
    action = {
      kind: 'sell',
      token: tokenOf(a.token, 'the token to sell'),
      percent: numberOf(a.percent, 'how much to sell', 1, 100),
    };
  else if (a.kind === 'alert') {
    const note = typeof a.note === 'string' ? a.note.trim() : '';
    if (note.length > 280)
      throw new SettingsProblem('Keep the note under 280 characters.');
    action = { kind: 'alert', ...(note && { note }) };
  } else throw new SettingsProblem('Pick what it does.');

  const budget =
    input.monthlyBudgetUsd === undefined ||
    input.monthlyBudgetUsd === null ||
    input.monthlyBudgetUsd === ''
      ? null
      : numberOf(input.monthlyBudgetUsd, 'the monthly budget', 1, 50_000);
  if (action.kind === 'buy' && budget !== null && budget < action.amountUsd)
    throw new SettingsProblem(
      'The monthly budget must cover at least one buy.',
    );
  if (action.kind === 'buy' && budget === null && input.after !== 'stop')
    throw new SettingsProblem(
      'A playbook that buys again and again needs a monthly budget.',
    );
  if (input.after !== 'keep' && input.after !== 'stop')
    throw new SettingsProblem('Pick what happens after it acts.');
  return {
    trigger,
    conditions,
    action,
    monthlyBudgetUsd: action.kind === 'buy' ? budget : null,
    after: input.after,
    timeZone: zone(input.timeZone),
  };
}

function ordinal(n: number) {
  const s =
    n % 10 === 1 && n !== 11
      ? 'st'
      : n % 10 === 2 && n !== 12
        ? 'nd'
        : n % 10 === 3 && n !== 13
          ? 'rd'
          : 'th';
  return `${n}${s}`;
}

const days = (d: number[]) =>
  d.length === 7
    ? 'every day'
    : d.join() === '1,2,3,4,5'
      ? 'every weekday'
      : `every ${d
          .map((x) => WEEKDAYS[x])
          .join(', ')
          .replace(/, ([^,]*)$/, ' and $1')}`;

function every(minutes: number) {
  if (minutes % 1440 === 0)
    return minutes === 1440 ? 'every day' : `every ${minutes / 1440} days`;
  if (minutes % 60 === 0)
    return minutes === 60 ? 'every hour' : `every ${minutes / 60} hours`;
  return `every ${minutes} minutes`;
}

function whenWords(t: Trigger): string {
  if (t.kind === 'price') {
    switch (t.move) {
      case 'below':
        return `When ${t.token} drops below ${usd(t.value)}`;
      case 'above':
        return `When ${t.token} goes above ${usd(t.value)}`;
      case 'falls':
        return `When ${t.token} falls ${t.value}% from its price at the start`;
      case 'rises':
        return `When ${t.token} rises ${t.value}% from its price at the start`;
    }
  }
  switch (t.repeat) {
    case 'daily':
      return `Every day at ${t.time}`;
    case 'weekly': {
      const d = days(t.days ?? []);
      return `${d[0].toUpperCase()}${d.slice(1)} at ${t.time}`;
    }
    case 'monthly':
      return `On the ${ordinal(t.dayOfMonth ?? 1)} of every month at ${t.time}`;
    case 'interval': {
      const e = every(t.everyMinutes ?? 60);
      return `${e[0].toUpperCase()}${e.slice(1)}`;
    }
  }
}

const conditionWords = (c: Condition) => `${c.token} is ${c.op} ${usd(c.usd)}`;

function actionWords(a: Action): string {
  if (a.kind === 'buy') return `buy ${usd(a.amountUsd)} of ${a.token}`;
  if (a.kind === 'sell')
    return a.percent === 100
      ? `sell all my ${a.token}`
      : `sell ${a.percent}% of my ${a.token}`;
  return a.note ? `tell me: “${a.note}”` : 'tell me';
}

/** The playbook in one sentence, e.g. "Every Monday at 09:00, if ETH is below $3,000, buy $25 of ETH. Up to $120 a month." */
export function sentenceOf(d: CustomDefinition): string {
  const conditions = d.conditions.length
    ? `, if ${d.conditions.map(conditionWords).join(' and ')}`
    : '';
  const tail = [
    d.monthlyBudgetUsd !== null && `Up to ${usd(d.monthlyBudgetUsd)} a month.`,
    d.after === 'stop' && 'Then stop.',
  ]
    .filter(Boolean)
    .join(' ');
  const body = `${whenWords(d.trigger)}${conditions}, ${actionWords(d.action)}`;
  // A note that ends its own sentence needs no second full stop.
  const end = /[.!?]”$/.test(body) ? '' : '.';
  return `${body}${end}${tail ? ` ${tail}` : ''}`;
}

/** The catalog entry of a user's own playbook. */
export function customInfo(row: {
  id: string;
  name: string;
  summary: string | null;
  definition: unknown;
}): PlaybookInfo & { custom: { id: string; definition: CustomDefinition } } {
  const d = row.definition as CustomDefinition;
  const t = d.trigger;
  const a = d.action;
  const limits = [
    d.monthlyBudgetUsd !== null &&
      `Never more than ${usd(d.monthlyBudgetUsd)} a month`,
    d.after === 'stop'
      ? 'Acts once, then stops'
      : 'Keeps going until you stop it',
    t.kind === 'price' &&
      d.after === 'keep' &&
      'Acts once per move: the price has to come back first',
    'Pause or stop it any time',
  ].filter((x): x is string => !!x);
  return {
    key: `custom:${row.id}`,
    name: row.name,
    category:
      a.kind === 'buy' ? 'invest' : a.kind === 'sell' ? 'protect' : 'informed',
    risk: 'low',
    summary: row.summary || sentenceOf(d),
    sentence: sentenceOf(d),
    fields: [],
    flow: {
      when: whenWords(t),
      check: d.conditions.length
        ? `Only if ${d.conditions.map(conditionWords).join(' and ')}`
        : d.monthlyBudgetUsd !== null
          ? 'This month’s buys stay within budget'
          : 'Nothing else',
      act: `${actionWords(a)[0].toUpperCase()}${actionWords(a).slice(1)}`,
      after: d.after === 'stop' ? 'Report, and stop' : 'Report, and keep going',
    },
    limits,
    practice:
      a.kind === 'alert'
        ? 'Nothing to practise: it only reads prices.'
        : 'Records pretend trades at real prices, so you can see how it would have gone.',
    trades: a.kind !== 'alert',
    custom: { id: row.id, definition: d },
  };
}

/** What a run's state keeps: practice holdings per token, the month's spend, a watch's start. */
interface State {
  holdings?: Record<string, { units: number; costUsd: number }>;
  month?: string;
  spentUsd?: number;
  fromPrice?: number;
  /** A price trigger went off and hasn't come back yet: not again until it does. */
  fired?: boolean;
  triggeredAt?: string;
}

const quiet = (state: Json): RunResult => ({
  kind: 'checked',
  text: '',
  card: { title: '', tone: 'neutral', lines: [] },
  state,
  report: false,
});

/** Runs a user's own playbook: its settings are its definition, plus its name. */
export const CUSTOM: PlaybookTemplate = {
  key: 'custom',
  name: 'Your playbook',
  category: 'invest',
  risk: 'low',
  summary: '',
  sentence: '',
  fields: [],
  flow: { when: '', check: '', act: '', after: '' },
  limits: [],
  practice: '',
  trades: true,
  settle(input) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 80)
      throw new SettingsProblem('Give it a name of up to 80 characters.');
    return { ...settleDefinition(input), name };
  },
  nameOf: (s) => s.name as string,
  sentenceOf: (s) => sentenceOf(s as unknown as CustomDefinition),
  timing(s, start): Timing {
    const t = (s as unknown as CustomDefinition).trigger;
    if (t.kind === 'price')
      return {
        repeat: 'interval',
        everyMinutes: WATCH_MINUTES,
        runAt: start,
        timeZone: 'UTC',
      };
    return {
      repeat: t.repeat,
      time: t.time ?? null,
      days: t.days ?? [],
      dayOfMonth: t.dayOfMonth ?? null,
      everyMinutes: t.everyMinutes ?? null,
      runAt: t.repeat === 'interval' ? start : null,
      timeZone: s.timeZone as string,
    };
  },
  tokens(s) {
    const d = s as unknown as CustomDefinition;
    const all = [
      ...(d.trigger.kind === 'price' ? [d.trigger.token] : []),
      ...d.conditions.map((c) => c.token),
      ...(d.action.kind === 'alert' ? [] : [d.action.token]),
    ];
    // A note with nothing to price still says where ETH is.
    return all.length ? [...new Set(all)] : ['ETH'];
  },
  async begin(s, price) {
    const t = (s as unknown as CustomDefinition).trigger;
    return t.kind === 'price' && (t.move === 'falls' || t.move === 'rises')
      ? { fromPrice: await price(t.token) }
      : {};
  },
  run({ settings, state: raw, prices, now }) {
    const d = settings as unknown as CustomDefinition;
    const state = raw as State & Json;
    const name = settings.name as string;
    const at = (t: FeedToken) => prices.get(t)!.usd;
    const t = d.trigger;
    let line = '';
    if (t.kind === 'price') {
      const p = at(t.token);
      const from = state.fromPrice ?? p;
      const hit =
        t.move === 'below'
          ? p < t.value
          : t.move === 'above'
            ? p > t.value
            : t.move === 'falls'
              ? p <= from * (1 - t.value / 100)
              : p >= from * (1 + t.value / 100);
      // Back on the other side: it can go off again.
      if (!hit) return quiet({ ...state, fired: false, lastPrice: p });
      if (state.fired) return quiet({ ...state, lastPrice: p });
      line = `${t.token} is ${usd(p)}${t.move === 'falls' || t.move === 'rises' ? ` (${pct(((p - from) / from) * 100)} from ${usd(from)})` : ''}`;
    }
    const unmet = d.conditions.filter((c) =>
      c.op === 'below' ? !(at(c.token) < c.usd) : !(at(c.token) > c.usd),
    );
    if (unmet.length) {
      // A watch waits quietly for its conditions; a timed run says it skipped.
      if (t.kind === 'price') return quiet(state);
      const why = unmet
        .map(
          (c) => `${c.token} is ${usd(at(c.token))}, not ${c.op} ${usd(c.usd)}`,
        )
        .join('; ');
      return {
        kind: 'skipped',
        text: `Skipped ${name} this time: ${why}.`,
        card: {
          title: `${name}: skipped`,
          tone: 'neutral',
          lines: unmet.map((c) => ({
            label: c.token,
            value: `${usd(at(c.token))} (needs ${c.op} ${usd(c.usd)})`,
          })),
        },
        state,
        report: true,
      };
    }

    const done = (result: Omit<RunResult, 'finished'>): RunResult => {
      const next = { ...result.state } as State & Json;
      if (t.kind === 'price') next.fired = true;
      if (d.after === 'stop') next.triggeredAt = now.toISOString();
      return {
        ...result,
        state: next,
        text:
          result.text +
          (d.after === 'stop'
            ? ' This playbook has done its job and stopped.'
            : ''),
        finished: d.after === 'stop',
      };
    };
    const lead = line ? `${line}. ` : '';
    const a = d.action;
    const holdings = { ...state.holdings };

    if (a.kind === 'buy') {
      const p = at(a.token);
      const month = monthIn(now, d.timeZone);
      const spent = state.month === month ? (state.spentUsd ?? 0) : 0;
      const budget = d.monthlyBudgetUsd;
      if (budget !== null && spent + a.amountUsd > budget + 1e-9)
        return {
          kind: 'skipped',
          text: `${lead}Skipped the buy: it would go over your ${usd(budget)} monthly budget (${usd(spent)} spent this month).`,
          card: {
            title: `${name}: skipped`,
            tone: 'neutral',
            lines: [
              {
                label: 'Spent this month',
                value: `${usd(spent)} of ${usd(budget)}`,
              },
              { label: `${a.token} price`, value: usd(p) },
            ],
          },
          state: { ...state, month, spentUsd: spent },
          report: true,
        };
      const bought = a.amountUsd / p;
      const h = holdings[a.token] ?? { units: 0, costUsd: 0 };
      const after = {
        units: h.units + bought,
        costUsd: h.costUsd + a.amountUsd,
      };
      holdings[a.token] = after;
      const worth = after.units * p;
      return done({
        kind: 'bought',
        text: `${lead}Practice: bought ${units(bought)} ${a.token} for ${usd(a.amountUsd)} at ${usd(p)}. This playbook would hold ${units(after.units)} ${a.token}, worth ${usd(worth)} (${pct(((worth - after.costUsd) / after.costUsd) * 100)}).`,
        card: {
          title: `Bought ${units(bought)} ${a.token}`,
          tone: 'good',
          lines: [
            { label: 'Paid', value: `${usd(a.amountUsd)} at ${usd(p)}` },
            { label: 'Holding', value: `${units(after.units)} ${a.token}` },
            ...(budget !== null
              ? [
                  {
                    label: 'This month',
                    value: `${usd(spent + a.amountUsd)} of ${usd(budget)}`,
                  },
                ]
              : []),
          ],
        },
        state: { ...state, holdings, month, spentUsd: spent + a.amountUsd },
        report: true,
      });
    }

    if (a.kind === 'sell') {
      const p = at(a.token);
      const h = holdings[a.token];
      const share = a.percent === 100 ? 'all' : `${a.percent}%`;
      if (!h?.units)
        return done({
          kind: 'sold',
          text: `${lead}Practice: live, I'd sell ${share} of your ${a.token} now, at ${usd(p)}.`,
          card: {
            title: `Would sell ${share} of your ${a.token}`,
            tone: 'alert',
            lines: [{ label: `${a.token} price`, value: usd(p) }],
          },
          state: { ...state },
          report: true,
        });
      const sold = h.units * (a.percent / 100);
      const proceeds = sold * p;
      const cost = h.costUsd * (a.percent / 100);
      holdings[a.token] = { units: h.units - sold, costUsd: h.costUsd - cost };
      return done({
        kind: 'sold',
        text: `${lead}Practice: sold ${units(sold)} ${a.token} for ${usd(proceeds)} at ${usd(p)} (${pct(((proceeds - cost) / cost) * 100)} on what it cost).`,
        card: {
          title: `Sold ${units(sold)} ${a.token}`,
          tone: proceeds >= cost ? 'good' : 'alert',
          lines: [
            { label: 'Got', value: `${usd(proceeds)} at ${usd(p)}` },
            { label: 'Left', value: `${units(h.units - sold)} ${a.token}` },
          ],
        },
        state: { ...state, holdings },
        report: true,
      });
    }

    const tokens = [...prices.keys()];
    return done({
      kind: 'alert',
      text: [
        line && `${line}.`,
        a.note,
        !line && tokens.map((k) => `${k} is ${usd(at(k))}.`).join(' '),
      ]
        .filter(Boolean)
        .join(' '),
      card: {
        title: name,
        tone: t.kind === 'price' ? 'alert' : 'neutral',
        lines: tokens.map((k) => ({ label: k, value: usd(at(k)) })),
      },
      state: { ...state },
      report: true,
    });
  },
};
