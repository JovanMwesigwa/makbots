import { MAX_INTERVAL, type Timing } from '../schedules/schedule-timing.js';
import type { Event } from '../integrations/predictions/prediction-markets.js';
import {
  andList,
  cap,
  everyOf,
  num,
  PLAYBOOK_TEMPLATES,
  SettingsProblem,
  time,
  usd,
  zone,
  type PlaybookField,
  type PlaybookInfo,
  type PlaybookTemplate,
} from './playbook-templates.js';

/**
 * Trading playbooks: agentic, trigger-gated. Code watches for the
 * template's trigger (a trend turning, funding getting crowded, a big move,
 * odds jumping, a market about to close, or just the time of day), cheaply
 * and without the model. When it fires, the agent is asked, in the
 * playbook's chat, to read the markets and decide within the template's
 * job and the playbook's mode: "inform" tells the user, "practice" trades
 * on paper, "live" with real money. What it may do there is held to the
 * mode and size in code (trading-scope.ts), and live orders still go
 * through the user's trading rules and approvals, as every order does.
 */

/** What a trading playbook trades or reads: perps, prediction markets, or both. */
export type TradingVenue = 'perps' | 'predictions' | 'both';
/** One venue's tools. */
export type VenueKind = 'perps' | 'predictions';
type Json = Record<string, unknown>;
type Mode = 'inform' | 'practice' | 'live';

/** A perps market now. */
export interface PerpQuote {
  name: string;
  price: number;
  change24hPercent: number | null;
  /** Funding as a yearly rate, in percent: positive, longs pay shorts. */
  fundingAprPercent: number;
}

/** What a check can read: cheap reads, no model. TradingFeeds provides them. */
export interface TradingFeeds {
  perp(market: string): Promise<PerpQuote>;
  /** The trend on hourly candles: up, down or sideways (null: too few candles). */
  trend(market: string): Promise<{
    trend: 'up' | 'down' | 'sideways' | null;
    price: number;
  }>;
  /** Open prediction events about a topic, busiest first; the most traded with no topic. */
  events(topic: string, limit: number): Promise<Event[]>;
}

/** Why it fired: for its card, and for the agent. */
export interface Signal {
  /** "BTC's trend turned up". */
  headline: string;
  lines: { label: string; value: string }[];
  /** The numbers, for the agent. */
  facts: string[];
}

export interface CheckContext {
  settings: Json;
  state: Json;
  now: Date;
  feeds: TradingFeeds;
  /**
   * Run now (a test, or a look): one that goes on a timetable goes at
   * once, without using up its time; one that watches for a move still
   * fires only on it, and says what it saw.
   */
  force?: boolean;
}

/** What a check found: why it fired (or null), its new state, and what it saw when it didn't. */
export interface CheckResult {
  signal: Signal | null;
  state: Json;
  /** What it saw, when it didn't fire: for a run now's answer. */
  note?: string;
}

export interface TradingSpec {
  venue: TradingVenue;
  /** The venues its chat may use, from its settings (one that covers both may be set to one). */
  venues?(settings: Json): VenueKind[];
  /** The modes it runs in, when not all three (e.g. one that only informs). */
  modes?: Mode[];
  /** Checked when it starts (the market is real), and the state it watches from. */
  begin(settings: Json, feeds: TradingFeeds): Promise<Json>;
  /** Its trigger: a signal when it fires, and its new state either way. */
  check(ctx: CheckContext): Promise<CheckResult>;
  /** What the agent is asked to do when it fires. */
  job(settings: Json, mode: Mode, signal: Signal): string;
}

export type TradingTemplate = PlaybookTemplate & { trading: TradingSpec };

const SIZE: PlaybookField = {
  key: 'sizeUsd',
  label: 'the most per trade',
  kind: 'usd',
  min: 5,
  max: 5000,
  default: 25,
};
const MARKET = (fallback: string): PlaybookField => ({
  key: 'market',
  label: 'the market',
  kind: 'market',
  default: fallback,
});
const TOPIC: PlaybookField = {
  key: 'topic',
  label: 'the topic',
  kind: 'text',
  maxLength: 60,
  blank: 'the busiest markets',
  default: '',
};
const EVERY = (fallback: number, options: number[]): PlaybookField => ({
  key: 'everyMinutes',
  label: 'how often it looks',
  kind: 'interval',
  min: 5,
  max: MAX_INTERVAL,
  options,
  default: fallback,
});
const TIME: PlaybookField = {
  key: 'time',
  label: 'the time',
  kind: 'time',
  default: '08:00',
};

const field = (t: PlaybookInfo, key: string) =>
  t.fields.find((f) => f.key === key)!;

/** "BTC", "xyz:GOLD": an exchange prefix in lower case, the market in upper. */
export function marketOf(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!/^([a-z0-9]{1,12}:)?[a-z0-9]{1,20}$/i.test(raw))
    throw new SettingsProblem('Name a Hyperliquid market, like BTC or ETH.');
  const [dex, name] = raw.includes(':') ? raw.split(':') : ['', raw];
  return dex
    ? `${dex.toLowerCase()}:${name.toUpperCase()}`
    : name.toUpperCase();
}

function textOf(value: unknown, f: PlaybookField): string {
  const t = value === undefined ? f.default : value;
  if (typeof t !== 'string')
    throw new SettingsProblem(`${cap(f.label)} must be words.`);
  const words = t.trim().replace(/\s+/g, ' ');
  if (words.length > (f.maxLength ?? 80))
    throw new SettingsProblem(
      `${cap(f.label)} can be at most ${f.maxLength} characters.`,
    );
  return words;
}

/** "BTC, ETH sol" → ["BTC", "ETH", "SOL"], up to five. */
export function marketsOf(value: unknown): string[] {
  const words = typeof value === 'string' ? value.split(/[\s,]+/) : [];
  const list = [...new Set(words.filter(Boolean).map(marketOf))];
  if (!list.length || list.length > 5)
    throw new SettingsProblem('Name one to five markets, like BTC, ETH, SOL.');
  return list;
}

/**
 * Every so many minutes, on the clock (counted from midnight UTC, so every
 * 30 minutes is :00 and :30), whenever it was started or last ran.
 */
const interval = (s: Json, start: Date): Timing => ({
  repeat: 'interval',
  everyMinutes: s.everyMinutes as number,
  runAt: new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()),
  ),
  timeZone: 'UTC',
});
const daily = (s: Json): Timing => ({
  repeat: 'daily',
  time: s.time as string,
  timeZone: s.timeZone as string,
});
const zoneOf = (input: Json) =>
  input.timeZone === undefined ? 'UTC' : zone(input.timeZone);

const price = (n: number) =>
  n >= 1000
    ? usd(Math.round(n))
    : `$${n.toLocaleString('en-US', { maximumSignificantDigits: 5 })}`;
const signed = (n: number, digits = 1) =>
  `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`;
const chance = (p: number) => `${Math.round(p * 100)}%`;

/** What the agent is asked to do with a trade, by mode. */
function act(mode: Mode, venue: VenueKind, sizeUsd: number, trade: string) {
  const size = usd(sizeUsd);
  if (mode === 'inform')
    return `Don't trade: tell me whether you would ${trade}, and why, in a few lines.`;
  const how =
    venue === 'perps'
      ? mode === 'practice'
        ? 'on paper (hyperliquid_create_strategy with paper true; a trigger level just past the price fills it almost at once)'
        : 'with my real money, within my trading rules'
      : mode === 'practice'
        ? 'on paper (prediction_paper_buy)'
        : 'with my real money (prediction_bet), within my betting rules';
  return `If it holds up, ${trade} ${how}, up to ${size}; if it doesn't, don't trade and say why.`;
}

const PERPS_STOPS =
  'Read hyperliquid_candles first. Use low leverage (2x unless my rules say less), a stop loss at least 1.5 ATR away and a take profit about twice the risk.';
const ODDS_CARE =
  'Odds are what the market gives an outcome, not facts: bet only with a clear reason, never on a hunch.';
const WRAP = 'End with two or three sentences: what you did, and why.';

const trendRider: TradingTemplate = {
  key: 'trend_rider',
  name: 'Trend rider',
  category: 'trade',
  risk: 'medium',
  summary: 'When a market’s trend turns, your agent looks at going with it.',
  sentence:
    "When {market}'s trend turns up or down, go with it, up to {sizeUsd} a trade. Look every {everyMinutes}.",
  fields: [MARKET('BTC'), SIZE, EVERY(60, [15, 30, 60, 240])],
  flow: {
    when: 'Every so often, as you pick',
    check: 'The hourly trend (20 and 50 hour averages): has it turned?',
    act: 'Your agent reads the charts and decides: a long on an up turn, a short on a down one',
    after: 'Keeps watching for the next turn',
  },
  limits: [
    'Code watches; your agent only looks when the trend turns',
    'At most your size per trade',
    'Live trades are checked against your trading rules',
  ],
  practice: 'Trades on paper at real prices: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      market: marketOf(input.market ?? field(this, 'market').default),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      everyMinutes:
        input.everyMinutes === undefined ? 60 : everyOf(input.everyMinutes),
      timeZone: zoneOf(input),
    };
  },
  timing: interval,
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) => `Trend rider · ${s.market as string}`,
  trading: {
    venue: 'perps',
    async begin(s, feeds) {
      const now = await feeds.trend(s.market as string);
      return { trend: now.trend };
    },
    async check({ settings, state, feeds }) {
      const market = settings.market as string;
      const now = await feeds.trend(market);
      const turned =
        (now.trend === 'up' || now.trend === 'down') &&
        now.trend !== state.trend;
      return {
        note: `${market}'s hourly trend is ${now.trend ?? 'unclear'} at ${price(now.price)}, no turn yet.`,
        state: { trend: now.trend },
        signal: turned
          ? {
              headline: `${market}'s trend turned ${now.trend}`,
              lines: [
                {
                  label: 'Trend',
                  value: `${(state.trend as string | null) ?? 'none'} → ${now.trend}`,
                },
                { label: 'Price', value: price(now.price) },
              ],
              facts: [
                `${market}'s hourly trend turned ${now.trend} (it was ${(state.trend as string) ?? 'unknown'}), at ${price(now.price)}.`,
              ],
            }
          : null,
      };
    },
    job(s, mode, signal) {
      const side = signal.headline.endsWith('up') ? 'a long' : 'a short';
      return [
        `Check whether the turn is real on the 1h and 4h candles. ${PERPS_STOPS}`,
        act(
          mode,
          'perps',
          s.sizeUsd as number,
          `open ${side} on ${s.market as string}`,
        ),
      ].join(' ');
    },
  },
};

const fundingHarvest: TradingTemplate = {
  key: 'funding_harvest',
  name: 'Funding harvester',
  category: 'trade',
  risk: 'medium',
  summary:
    'When funding gets crowded, your agent looks at taking the side that gets paid.',
  sentence:
    "When {market}'s funding passes {fundingAprPercent} a year either way, take the side that gets paid, up to {sizeUsd}.",
  fields: [
    MARKET('ETH'),
    {
      key: 'fundingAprPercent',
      label: 'the funding rate',
      kind: 'percent',
      min: 5,
      max: 1000,
      default: 50,
    },
    SIZE,
  ],
  flow: {
    when: 'Every 30 minutes',
    check: 'Funding, as a yearly rate: past your level either way?',
    act: 'Your agent decides on the side funding pays (short when longs pay, long when shorts pay)',
    after: 'Waits until funding cools to half your level before looking again',
  },
  limits: [
    'Code watches; your agent only looks when funding is crowded',
    'At most your size per trade',
    'Live trades are checked against your trading rules',
  ],
  practice: 'Trades on paper at real prices: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      market: marketOf(input.market ?? field(this, 'market').default),
      fundingAprPercent: num(
        input.fundingAprPercent,
        field(this, 'fundingAprPercent'),
      ),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: (_s, start) => interval({ everyMinutes: 30 }, start),
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) => `Funding harvester · ${s.market as string}`,
  trading: {
    venue: 'perps',
    async begin(s, feeds) {
      await feeds.perp(s.market as string);
      return { armed: true };
    },
    async check({ settings, state, feeds }) {
      const market = settings.market as string;
      const level = settings.fundingAprPercent as number;
      const q = await feeds.perp(market);
      const apr = q.fundingAprPercent;
      const crowded = Math.abs(apr) >= level;
      const armed = state.armed !== false;
      if (!crowded || !armed)
        return {
          // Armed again once it has cooled to half the level.
          state: { armed: armed || Math.abs(apr) < level / 2 },
          signal: null,
          note: crowded
            ? `${market}'s funding is ${signed(apr, 0)} a year: it already went off, and goes again once funding cools below ${level / 2}%.`
            : `${market}'s funding is ${signed(apr, 0)} a year, inside your ${level}% level.`,
        };
      const payer = apr > 0 ? 'Longs pay shorts' : 'Shorts pay longs';
      return {
        state: { armed: false },
        signal: {
          headline: `${market} funding is ${signed(apr, 0)} a year`,
          lines: [
            { label: 'Funding', value: `${signed(apr, 0)} a year` },
            { label: 'Who pays', value: payer },
            { label: 'Price', value: price(q.price) },
          ],
          facts: [
            `${market}'s funding is ${signed(apr, 1)} a year (${payer.toLowerCase()}), past the ${level}% level; price ${price(q.price)}, ${q.change24hPercent === null ? '' : `${signed(q.change24hPercent)} in 24 hours`}.`,
          ],
        },
      };
    },
    job(s, mode, signal) {
      const side = signal.lines[1].value.startsWith('Longs')
        ? 'a short'
        : 'a long';
      return [
        `Funding pays ${side === 'a short' ? 'shorts' : 'longs'}. Look at whether the trend fights that side; skip it if it does strongly. ${PERPS_STOPS}`,
        act(
          mode,
          'perps',
          s.sizeUsd as number,
          `open ${side} on ${s.market as string}`,
        ),
      ].join(' ');
    },
  },
};

const moveWatch: TradingTemplate = {
  key: 'move_watch',
  name: 'Big move',
  category: 'trade',
  risk: 'medium',
  summary:
    'When a market moves hard, your agent decides: ride it, fade it, or wait.',
  sentence:
    'When {market} moves {movePercent} either way, decide whether to trade it, up to {sizeUsd}.',
  fields: [
    MARKET('SOL'),
    {
      key: 'movePercent',
      label: 'the move',
      kind: 'percent',
      min: 0.5,
      max: 50,
      default: 3,
    },
    SIZE,
  ],
  flow: {
    when: 'Every 15 minutes',
    check: 'How far the price has moved since it last looked',
    act: 'Your agent judges it: a breakout to ride, an overshoot to fade, or nothing',
    after: 'Watches from the new price',
  },
  limits: [
    'Code watches; your agent only looks on a big move',
    'At most your size per trade',
    'Live trades are checked against your trading rules',
  ],
  practice: 'Trades on paper at real prices: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      market: marketOf(input.market ?? field(this, 'market').default),
      movePercent: num(input.movePercent, field(this, 'movePercent')),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: (_s, start) => interval({ everyMinutes: 15 }, start),
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) => `Big move · ${s.market as string}`,
  trading: {
    venue: 'perps',
    async begin(s, feeds) {
      const q = await feeds.perp(s.market as string);
      return { from: q.price };
    },
    async check({ settings, state, feeds }) {
      const market = settings.market as string;
      const q = await feeds.perp(market);
      const from = Number(state.from) || q.price;
      const move = ((q.price - from) / from) * 100;
      if (Math.abs(move) < (settings.movePercent as number))
        return {
          state: { from },
          signal: null,
          note: `${market} is ${price(q.price)}, ${signed(move)} since it last looked: under your ${settings.movePercent as number}% move.`,
        };
      return {
        state: { from: q.price },
        signal: {
          headline: `${market} moved ${signed(move)}`,
          lines: [
            {
              label: 'Move',
              value: `${price(from)} → ${price(q.price)} (${signed(move)})`,
            },
            {
              label: '24 hours',
              value:
                q.change24hPercent === null ? '—' : signed(q.change24hPercent),
            },
          ],
          facts: [
            `${market} moved ${signed(move)} since it was last looked at, from ${price(from)} to ${price(q.price)}.`,
          ],
        },
      };
    },
    job(s, mode) {
      return [
        `Judge the move on the 1h candles and the order book: a breakout to go with, an overshoot to fade, or nothing clear. ${PERPS_STOPS}`,
        act(
          mode,
          'perps',
          s.sizeUsd as number,
          `trade ${s.market as string} the way you judge it`,
        ),
      ].join(' ');
    },
  },
};

const perpsBrief: TradingTemplate = {
  key: 'perps_brief',
  name: 'Daily perps desk',
  category: 'trade',
  risk: 'medium',
  summary:
    'Each morning your agent reviews your markets and acts on the best setup.',
  sentence:
    'Every day at {time}, review {markets} and act on the best setup, up to {sizeUsd}.',
  fields: [
    TIME,
    {
      key: 'markets',
      label: 'the markets',
      kind: 'text',
      maxLength: 80,
      default: 'BTC, ETH, SOL',
    },
    SIZE,
  ],
  flow: {
    when: 'Every day at your time',
    check: 'Nothing: it always goes',
    act: 'Your agent scans your markets for setups and takes the best one, if any is good',
    after: 'Again tomorrow',
  },
  limits: [
    'One trade a day at most',
    'At most your size per trade',
    'Live trades are checked against your trading rules',
  ],
  practice: 'Trades on paper at real prices: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      time: time(input.time, field(this, 'time')),
      markets: marketsOf(input.markets ?? field(this, 'markets').default).join(
        ', ',
      ),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: daily,
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  trading: {
    venue: 'perps',
    async begin(s, feeds) {
      for (const m of marketsOf(s.markets)) await feeds.perp(m);
      return {};
    },
    check: async ({ settings }) => ({
      state: {},
      signal: {
        headline: 'Time for the daily review',
        lines: [{ label: 'Markets', value: settings.markets as string }],
        facts: [`The daily review of ${settings.markets as string}.`],
      },
    }),
    job(s, mode) {
      return [
        `Run hyperliquid_opportunities for ${s.markets as string}. Take at most one trade, only a setup scoring 60 or more. ${PERPS_STOPS}`,
        act(mode, 'perps', s.sizeUsd as number, 'take the best setup'),
      ].join(' ');
    },
  },
};

/** The first outcome's price in each market, by id. */
function oddsOf(
  events: Event[],
): Map<string, { question: string; p: number; event: string }> {
  const odds = new Map<
    string,
    { question: string; p: number; event: string }
  >();
  for (const e of events)
    for (const m of e.markets.slice(0, 3))
      if (m.outcomes[0] && !m.closed)
        odds.set(m.id, {
          question: m.question,
          p: m.outcomes[0].price,
          event: e.title,
        });
  return odds;
}

const topicWords = (s: Json) => (s.topic as string) || 'the busiest markets';
const searchHint = (s: Json) =>
  s.topic
    ? `prediction_search for "${s.topic as string}"`
    : 'prediction_search with no query (the most traded)';

const oddsMover: TradingTemplate = {
  key: 'odds_mover',
  name: 'Odds mover',
  category: 'trade',
  risk: 'medium',
  summary:
    'When the odds jump on a market, your agent decides whether it’s worth a bet.',
  sentence:
    'When the odds on {topic} move by {movePoints}, decide whether to bet, up to {sizeUsd}.',
  fields: [
    TOPIC,
    {
      key: 'movePoints',
      label: 'the move in points',
      kind: 'percent',
      min: 2,
      max: 50,
      default: 10,
    },
    SIZE,
  ],
  flow: {
    when: 'Every 30 minutes',
    check:
      'The odds on the busiest markets about your topic: has any moved that far?',
    act: 'Your agent reads the market and decides: back the move, fade it, or leave it',
    after: 'Watches from the new odds',
  },
  limits: [
    'Code watches; your agent only looks when odds jump',
    'At most your size per bet',
    'Live bets are checked against your betting rules',
  ],
  practice: 'Bets on paper at the real order book: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      topic: textOf(input.topic, field(this, 'topic')),
      movePoints: num(input.movePoints, field(this, 'movePoints')),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: (_s, start) => interval({ everyMinutes: 30 }, start),
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) => (s.topic ? `Odds mover · ${s.topic as string}` : 'Odds mover'),
  trading: {
    venue: 'predictions',
    async begin(s, feeds) {
      const odds = oddsOf(await feeds.events(s.topic as string, 10));
      return {
        last: Object.fromEntries([...odds].map(([id, o]) => [id, o.p])),
      };
    },
    async check({ settings, state, feeds }) {
      const odds = oddsOf(await feeds.events(settings.topic as string, 10));
      const last = (state.last ?? {}) as Record<string, number>;
      const points = settings.movePoints as number;
      const moved = [...odds]
        .filter(([id]) => last[id] !== undefined)
        .map(([id, o]) => ({
          id,
          ...o,
          from: last[id],
          move: (o.p - last[id]) * 100,
        }))
        .filter((m) => Math.abs(m.move) >= points)
        .sort((a, b) => Math.abs(b.move) - Math.abs(a.move))
        .slice(0, 3);
      const next = Object.fromEntries([...odds].map(([id, o]) => [id, o.p]));
      if (!moved.length)
        return {
          state: { last: next },
          signal: null,
          note: `No odds on ${topicWords(settings)} moved ${points} points since it last looked (${odds.size} markets watched).`,
        };
      return {
        state: { last: next },
        signal: {
          headline:
            moved.length === 1
              ? 'Odds moved on a market'
              : `Odds moved on ${moved.length} markets`,
          lines: moved.map((m) => ({
            label: m.question,
            value: `${chance(m.from)} → ${chance(m.p)}`,
          })),
          facts: moved.map(
            (m) =>
              `"${m.question}" (market id ${m.id}): its first outcome went from ${chance(m.from)} to ${chance(m.p)}.`,
          ),
        },
      };
    },
    job(s, mode) {
      return [
        `Read each market (prediction_market): is there news or a reason behind the move, and is the price now fair? ${ODDS_CARE}`,
        act(
          mode,
          'predictions',
          s.sizeUsd as number,
          'bet on the one with the clearest edge',
        ),
      ].join(' ');
    },
  },
};

const valueHunter: TradingTemplate = {
  key: 'value_hunter',
  name: 'Value hunter',
  category: 'trade',
  risk: 'medium',
  summary:
    'Every few hours your agent looks for odds that look wrong on your topic.',
  sentence:
    'Every {everyMinutes}, look for mispriced odds on {topic} and bet on the best, up to {sizeUsd}.',
  fields: [TOPIC, EVERY(240, [60, 240, 720, 1440]), SIZE],
  flow: {
    when: 'Every few hours, as you pick',
    check: 'Nothing: it always goes',
    act: 'Your agent compares the odds across markets and platforms, and with what it knows',
    after: 'Again next time',
  },
  limits: [
    'One bet a run at most',
    'At most your size per bet',
    'Live bets are checked against your betting rules',
  ],
  practice: 'Bets on paper at the real order book: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      topic: textOf(input.topic, field(this, 'topic')),
      everyMinutes:
        input.everyMinutes === undefined ? 240 : everyOf(input.everyMinutes),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: interval,
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) =>
    s.topic ? `Value hunter · ${s.topic as string}` : 'Value hunter',
  trading: {
    venue: 'predictions',
    begin: async () => ({}),
    check: async ({ settings }) => ({
      state: {},
      signal: {
        headline: 'Time to look for value',
        lines: [{ label: 'Topic', value: topicWords(settings) }],
        facts: [`The regular look for value on ${topicWords(settings)}.`],
      },
    }),
    job(s, mode) {
      return [
        `Use ${searchHint(s)}, then prediction_compare where it helps. Look for odds that disagree with each other or with plain facts. ${ODDS_CARE} One bet at most.`,
        act(mode, 'predictions', s.sizeUsd as number, 'bet on the best value'),
      ].join(' ');
    },
  },
};

const DAY_MS = 24 * 60 * 60 * 1000;

const closingSoon: TradingTemplate = {
  key: 'closing_soon',
  name: 'Closing soon',
  category: 'trade',
  risk: 'medium',
  summary:
    'When markets on your topic are about to be decided, your agent takes a last look.',
  sentence:
    'When markets on {topic} close within a day, take a last look and bet if it’s clear, up to {sizeUsd}.',
  fields: [TOPIC, SIZE],
  flow: {
    when: 'Every hour',
    check:
      'Markets on your topic that are decided within 24 hours, not seen before',
    act: 'Your agent reads them and bets only where the outcome is clear and the price lags',
    after: 'Each market looked at once',
  },
  limits: [
    'Each market looked at once',
    'At most your size per bet',
    'Live bets are checked against your betting rules',
  ],
  practice: 'Bets on paper at the real order book: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      topic: textOf(input.topic, field(this, 'topic')),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: (_s, start) => interval({ everyMinutes: 60 }, start),
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) =>
    s.topic ? `Closing soon · ${s.topic as string}` : 'Closing soon',
  trading: {
    venue: 'predictions',
    begin: async () => ({ seen: [] }),
    async check({ settings, state, now, feeds }) {
      const events = await feeds.events(settings.topic as string, 20);
      const seen = new Set((state.seen ?? []) as string[]);
      const soon = events
        .flatMap((e) => e.markets.slice(0, 3))
        .filter((m) => {
          const end = m.endDate ? Date.parse(m.endDate) : NaN;
          return (
            !m.closed &&
            !seen.has(m.id) &&
            end > now.getTime() &&
            end - now.getTime() <= DAY_MS
          );
        })
        .slice(0, 3);
      const kept = [...seen, ...soon.map((m) => m.id)].slice(-100);
      if (!soon.length)
        return {
          state: { seen: kept },
          signal: null,
          note: `No new markets on ${topicWords(settings)} close within a day.`,
        };
      return {
        state: { seen: kept },
        signal: {
          headline:
            soon.length === 1
              ? 'A market closes within a day'
              : `${soon.length} markets close within a day`,
          lines: soon.map((m) => ({
            label: m.question,
            value: m.outcomes
              .slice(0, 2)
              .map((o) => `${o.name} ${chance(o.price)}`)
              .join(' · '),
          })),
          facts: soon.map(
            (m) =>
              `"${m.question}" (market id ${m.id}) is decided by ${m.endDate}; ${m.outcomes.map((o) => `${o.name} ${chance(o.price)}`).join(', ')}.`,
          ),
        },
      };
    },
    job(s, mode) {
      return [
        `Read each market (prediction_market). Bet only where the outcome is all but settled and the price still lags it. ${ODDS_CARE}`,
        act(
          mode,
          'predictions',
          s.sizeUsd as number,
          'bet on the clearest one',
        ),
      ].join(' ');
    },
  },
};

const oddsBrief: TradingTemplate = {
  key: 'odds_brief',
  name: 'Daily odds desk',
  category: 'trade',
  risk: 'low',
  summary:
    'Each morning, the markets on your topic and what moved, with a bet if one stands out.',
  sentence:
    'Every day at {time}, review the odds on {topic} and act on the best one, up to {sizeUsd}.',
  fields: [TIME, TOPIC, SIZE],
  flow: {
    when: 'Every day at your time',
    check: 'Nothing: it always goes',
    act: 'Your agent reviews the markets and what moved, and bets if one stands out',
    after: 'Again tomorrow',
  },
  limits: [
    'One bet a day at most',
    'At most your size per bet',
    'Live bets are checked against your betting rules',
  ],
  practice: 'Bets on paper at the real order book: nothing is spent.',
  trades: true,
  settle(input) {
    return {
      time: time(input.time, field(this, 'time')),
      topic: textOf(input.topic, field(this, 'topic')),
      sizeUsd: num(input.sizeUsd, field(this, 'sizeUsd')),
      timeZone: zoneOf(input),
    };
  },
  timing: daily,
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) =>
    s.topic ? `Daily odds desk · ${s.topic as string}` : 'Daily odds desk',
  trading: {
    venue: 'predictions',
    begin: async () => ({}),
    check: async ({ settings }) => ({
      state: {},
      signal: {
        headline: 'Time for the daily odds review',
        lines: [{ label: 'Topic', value: topicWords(settings) }],
        facts: [`The daily odds review of ${topicWords(settings)}.`],
      },
    }),
    job(s, mode) {
      return [
        `Use ${searchHint(s)}: say what moved and what the markets expect, in a few lines. ${ODDS_CARE} One bet at most.`,
        act(
          mode,
          'predictions',
          s.sizeUsd as number,
          'bet on the one that stands out',
        ),
      ].join(' ');
    },
  },
};

/** Times of day an opportunity digest can go out, at these local hours. */
const SLOTS = { morning: 8, noon: 12, evening: 18 } as const;
/** Hours a time still goes in, if its first look was missed (a deploy, a feed down). */
const SLOT_HOURS = 2;
type Slot = keyof typeof SLOTS;
const SLOT_NAMES = Object.keys(SLOTS) as Slot[];

/**
 * Its categories, as tags: Hyperliquid's (crypto, stocks, commodities) and
 * prediction markets' (PREDICTION_CATEGORIES). Any other tag is a topic,
 * searched for ("AI", "elections"). None: every category.
 */
const PERPS_CATEGORIES = ['crypto', 'stocks', 'commodities'];
const PREDICTION_TAGS = [
  'crypto',
  'commodities',
  'sports',
  'politics',
  'tech',
  'finance',
  'weather',
];
const DIGEST_CATEGORIES = [
  'crypto',
  'stocks',
  'commodities',
  'sports',
  'politics',
  'tech',
  'finance',
  'weather',
];
/** At most this many tags, each at most this long. */
const MAX_TAGS = 5;
const TAG_LENGTH = 30;
const DIGEST_MARKETS = {
  both: 'perps and prediction markets',
  perps: 'perps',
  predictions: 'prediction markets',
} as const;

/** The local hour and date in a time zone. */
function localNow(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
  };
}

/** Its tags split: categories a venue lists by, and topics to search for. */
function tagsOf(s: Json) {
  const tags = (s.categories ?? []) as string[];
  return {
    tags,
    topics: tags.filter((t) => !DIGEST_CATEGORIES.includes(t)),
    perps: tags.filter((t) => PERPS_CATEGORIES.includes(t)),
    predictions: tags.filter((t) => PREDICTION_TAGS.includes(t)),
  };
}

/**
 * The venues a digest reads: perps only have crypto, stocks and
 * commodities; prediction markets have no stocks. A topic is searched on both.
 */
const digestVenues = (s: Json): VenueKind[] => {
  const t = tagsOf(s);
  const any = !t.tags.length;
  const perps =
    s.markets !== 'predictions' &&
    (any || t.perps.length > 0 || t.topics.length > 0);
  const predictions =
    s.markets !== 'perps' &&
    (any || t.predictions.length > 0 || t.topics.length > 0);
  return [
    ...(perps ? (['perps'] as const) : []),
    ...(predictions ? (['predictions'] as const) : []),
  ];
};

/** Tags as given: trimmed, lower case, no repeats. */
function tagList(value: unknown): string[] {
  const raw = value === undefined ? [] : value;
  const list = typeof raw === 'string' ? raw.split(',') : raw;
  if (!Array.isArray(list) || list.some((t) => typeof t !== 'string'))
    throw new SettingsProblem(
      'Categories must be words, like crypto or sports.',
    );
  const tags = [
    ...new Set(
      (list as string[])
        .map((t) => t.trim().replace(/\s+/g, ' ').toLowerCase())
        .filter((t) => t && t !== 'any'),
    ),
  ];
  if (tags.length > MAX_TAGS)
    throw new SettingsProblem(`Pick up to ${MAX_TAGS} categories.`);
  if (tags.some((t) => t.length > TAG_LENGTH))
    throw new SettingsProblem(
      `Keep each category under ${TAG_LENGTH} characters.`,
    );
  return tags;
}

const opportunityDigest: TradingTemplate = {
  key: 'opportunity_digest',
  name: 'Opportunity digest',
  category: 'trade',
  risk: 'low',
  summary:
    'The best trade opportunities in the categories you pick, every morning, noon or evening.',
  sentence:
    'Every {times}, send me the best trade opportunities in {categories} on {markets}.',
  fields: [
    {
      key: 'times',
      label: 'when',
      kind: 'choices',
      options: SLOT_NAMES,
      optionLabels: {
        morning: 'morning (8:00)',
        noon: 'noon (12:00)',
        evening: 'evening (18:00)',
      },
      default: ['morning'],
    },
    {
      key: 'categories',
      label: 'the categories',
      kind: 'tags',
      options: DIGEST_CATEGORIES,
      maxItems: MAX_TAGS,
      maxLength: TAG_LENGTH,
      blank: 'every category',
      default: [],
    },
    {
      key: 'markets',
      label: 'the markets',
      kind: 'choice',
      options: Object.keys(DIGEST_MARKETS),
      optionLabels: DIGEST_MARKETS,
      default: 'both',
    },
  ],
  flow: {
    when: 'Every morning, noon or evening, as you pick',
    check: 'Nothing: it always goes at those times',
    act: 'Your agent picks the best setups and markets to watch in your categories, shown as cards you can trade from with one tap',
    after: 'Again at the next time you picked',
  },
  limits: [
    'Never trades on its own',
    'You start any opportunity from its card, on paper or live',
  ],
  practice: 'Nothing to practise: it only tells you.',
  trades: false,
  settle(input) {
    const times = input.times === undefined ? ['morning'] : input.times;
    if (
      !Array.isArray(times) ||
      !times.length ||
      times.some((t) => !SLOT_NAMES.includes(t as Slot))
    )
      throw new SettingsProblem('Pick morning, noon or evening, or a few.');
    // "category" was one tag, before there could be several.
    const categories = tagList(input.categories ?? input.category);
    const markets = input.markets ?? 'both';
    if (!(typeof markets === 'string' && markets in DIGEST_MARKETS))
      throw new SettingsProblem('Pick perps, prediction markets, or both.');
    const settings = {
      // In the day's order, whatever order they were picked in.
      times: SLOT_NAMES.filter((t) => times.includes(t)),
      categories,
      markets,
      timeZone: zoneOf(input),
    };
    if (!digestVenues(settings).length)
      throw new SettingsProblem(
        markets === 'perps'
          ? `Perps have crypto, stocks and commodities, not ${andList(categories)}: add one of those, or prediction markets.`
          : 'Prediction markets have no stocks category: add finance, or perps.',
      );
    return settings;
  },
  // Looks every half hour; goes once at each time picked (checked in its trigger).
  timing: (_s, start) => interval({ everyMinutes: 30 }, start),
  tokens: () => [],
  begin: async () => ({}),
  run: () => {
    throw new Error('Trading playbooks run through their check');
  },
  nameOf: (s) => {
    const tags = (s.categories ?? []) as string[];
    return tags.length
      ? `Opportunity digest · ${tags.map(cap).join(', ')}`
      : 'Opportunity digest';
  },
  trading: {
    venue: 'both',
    venues: digestVenues,
    modes: ['inform'],
    begin: async () => ({ sent: [] }),
    check({ settings, state, now, force }) {
      const { date, hour } = localNow(now, settings.timeZone as string);
      const sent = (state.sent ?? []) as string[];
      const due = (settings.times as Slot[]).find(
        (t) =>
          hour >= SLOTS[t] &&
          hour < SLOTS[t] + SLOT_HOURS &&
          !sent.includes(`${date} ${t}`),
      );
      // Run now: goes at once, as the time of day it is, its times kept.
      const slot =
        due ??
        (force
          ? hour < 11
            ? 'morning'
            : hour < 16
              ? 'noon'
              : 'evening'
          : null);
      if (!slot)
        return Promise.resolve({
          state,
          signal: null,
          note: `It goes at ${andList((settings.times as Slot[]).map((t) => `${SLOTS[t]}:00`))}, your time.`,
        });
      const tags = (settings.categories ?? []) as string[];
      const what = tags.length ? andList(tags) : 'every category';
      return Promise.resolve({
        // The last few, so each time goes once a day (a run now uses none up).
        state: due ? { sent: [...sent, `${date} ${slot}`].slice(-9) } : state,
        signal: {
          headline: `Your ${slot} opportunities`,
          lines: [
            {
              label: 'Markets',
              value:
                DIGEST_MARKETS[settings.markets as keyof typeof DIGEST_MARKETS],
            },
            { label: 'Categories', value: what },
          ],
          facts: [`The ${slot} digest of trade opportunities in ${what}.`],
        },
      });
    },
    job(s) {
      const t = tagsOf(s);
      const venues = digestVenues(s);
      const quoted = (list: string[]) => andList(list.map((x) => `"${x}"`));
      const steps: string[] = [];
      if (venues.includes('perps')) {
        if (!t.tags.length)
          steps.push('hyperliquid_opportunities for the whole market');
        for (const c of t.perps)
          steps.push(
            c === 'crypto'
              ? 'hyperliquid_opportunities for the busiest crypto markets'
              : `hyperliquid_markets to find the ${c} markets, then hyperliquid_opportunities with the busiest few`,
          );
        if (t.topics.length)
          steps.push(
            `hyperliquid_markets to find markets about ${quoted(t.topics)}, and hyperliquid_opportunities with any there are`,
          );
      }
      if (venues.includes('predictions')) {
        if (!t.tags.length)
          steps.push('prediction_opportunities with no category');
        for (const c of t.predictions)
          steps.push(`prediction_opportunities in the "${c}" category`);
        for (const topic of t.topics)
          steps.push(`prediction_opportunities about "${topic}"`);
      }
      return `Send me the trade opportunities worth a look now, as cards: ${steps.join('; ')}. Skip a search that finds nothing, without saying much about it. Then, in two or three lines, what stands out and why. Don't trade: I start what I like from the cards. Never promise any will work.`;
    },
  },
};

export const TRADING_TEMPLATES: readonly TradingTemplate[] = [
  opportunityDigest,
  trendRider,
  fundingHarvest,
  moveWatch,
  perpsBrief,
  oddsMover,
  valueHunter,
  closingSoon,
  oddsBrief,
];

export const tradingTemplateNamed = (key: string) =>
  TRADING_TEMPLATES.find((t) => t.key === key);

export const isTrading = (t: PlaybookTemplate): t is TradingTemplate =>
  'trading' in t;

/** Any ready-made playbook, trading ones included. */
export const templateNamed = (key: string): PlaybookTemplate | undefined =>
  PLAYBOOK_TEMPLATES.find((t) => t.key === key) ?? tradingTemplateNamed(key);

/** The modes a playbook can run in: trading ones all three, the others practice. */
export const modesOf = (t: PlaybookTemplate): Mode[] =>
  isTrading(t)
    ? (t.trading.modes ?? ['inform', 'practice', 'live'])
    : ['practice'];

/** The venues a trading playbook's chat may use, with these settings. */
export const venuesOf = (t: TradingTemplate, settings: Json): VenueKind[] =>
  t.trading.venues?.(settings) ??
  (t.trading.venue === 'both' ? ['perps', 'predictions'] : [t.trading.venue]);

/** The catalog as the app shows it: the trading playbooks with their venue and modes. */
export const catalog = (): (PlaybookInfo & {
  venue?: TradingVenue;
  modes: Mode[];
})[] =>
  [...PLAYBOOK_TEMPLATES, ...TRADING_TEMPLATES].map((t) => ({
    key: t.key,
    name: t.name,
    category: t.category,
    risk: t.risk,
    summary: t.summary,
    sentence: t.sentence,
    fields: t.fields,
    flow: t.flow,
    limits: t.limits,
    practice: t.practice,
    trades: t.trades,
    ...(isTrading(t) && { venue: t.trading.venue }),
    modes: modesOf(t),
  }));

/**
 * What the agent is asked when a trading playbook fires: why, its job, and
 * how it reports. The mode and size are held in code too (trading-scope.ts).
 */
export function tradingRequest(
  template: TradingTemplate,
  name: string,
  settings: Json,
  mode: Mode,
  signal: Signal,
): string {
  const modeWords =
    template.trading.modes?.length === 1
      ? 'tells me only'
      : mode === 'inform'
        ? 'informs only'
        : mode === 'practice'
          ? 'paper'
          : 'live';
  return [
    `My playbook “${name}” (${modeWords}) fired: ${signal.headline}.`,
    ...signal.facts,
    '',
    template.trading.job(settings, mode, signal),
    WRAP,
  ].join('\n');
}
