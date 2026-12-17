import { nextRun } from '../schedules/schedule-timing.js';
import { describe, expect, it } from 'vitest';
import type { Event } from '../integrations/predictions/prediction-markets.js';
import { ToolInputError } from '../integrations/integration-tools.js';
import { describe as sentence, SettingsProblem } from './playbook-templates.js';
import {
  catalog,
  marketOf,
  marketsOf,
  tradingRequest,
  tradingTemplateNamed,
  type TradingFeeds,
  type TradingTemplate,
} from './trading-playbooks.js';
import { checkTrade, scopedTools, type TradingScope } from './trading-scope.js';

const now = new Date('2026-12-18T09:00:00Z');

function feeds(over: Partial<TradingFeeds> = {}): TradingFeeds {
  return {
    perp: async (name) => ({
      name,
      price: 100,
      change24hPercent: 1,
      fundingAprPercent: 10,
    }),
    trend: async () => ({ trend: 'sideways', price: 100 }),
    events: async () => [],
    ...over,
  };
}

const named = (key: string) => tradingTemplateNamed(key) as TradingTemplate;

function event(markets: { id: string; p: number; end?: string }[]): Event {
  return {
    id: 'e1',
    slug: null,
    title: 'An event',
    endDate: null,
    volumeUsd: 1,
    volume24hUsd: 1,
    marketCount: markets.length,
    teams: [],
    markets: markets.map((m) => ({
      id: m.id,
      question: `Question ${m.id}?`,
      slug: null,
      label: null,
      outcomes: [
        { name: 'Yes', price: m.p, tokenId: 'y', assetId: 'y' },
        { name: 'No', price: 1 - m.p, tokenId: 'n', assetId: 'n' },
      ],
      volumeUsd: 1,
      volume24hUsd: 1,
      liquidityUsd: 1,
      dayChange: null,
      endDate: m.end ?? null,
      closed: false,
      acceptingOrders: true,
      minShares: 5,
      winner: null,
      payouts: null,
    })),
  } as unknown as Event;
}

describe('trading playbooks', () => {
  it('lists them in the catalog with their venue and all three modes', () => {
    const trading = catalog().filter((t) => t.category === 'trade');
    expect(trading.map((t) => t.key)).toEqual([
      'opportunity_digest',
      'trend_rider',
      'funding_harvest',
      'move_watch',
      'perps_brief',
      'odds_mover',
      'value_hunter',
      'closing_soon',
      'odds_brief',
    ]);
    for (const t of trading)
      expect(t.modes).toEqual(
        t.key === 'opportunity_digest'
          ? ['inform']
          : ['inform', 'practice', 'live'],
      );
    expect(catalog().find((t) => t.key === 'weekly_buy')?.modes).toEqual([
      'practice',
    ]);
  });

  it('settles markets and fills in the sentence', () => {
    const t = named('trend_rider');
    const s = t.settle({ market: 'eth', sizeUsd: 40 });
    expect(s).toMatchObject({ market: 'ETH', sizeUsd: 40, everyMinutes: 60 });
    expect(sentence(t, s)).toBe(
      "When ETH's trend turns up or down, go with it, up to $40 a trade. Look every hour.",
    );
    expect(marketOf('xyz:gold')).toBe('xyz:GOLD');
    expect(marketsOf('btc, eth sol')).toEqual(['BTC', 'ETH', 'SOL']);
    expect(() => marketOf('not a market!')).toThrow(SettingsProblem);
    expect(() => t.settle({ sizeUsd: 1 })).toThrow(SettingsProblem);
  });

  it('says "the busiest markets" for an empty topic', () => {
    const t = named('odds_mover');
    expect(sentence(t, t.settle({}))).toBe(
      'When the odds on the busiest markets move by 10%, decide whether to bet, up to $25.',
    );
  });

  it('trend rider fires only when the trend turns up or down', async () => {
    const t = named('trend_rider');
    const settings = t.settle({ market: 'BTC' });
    const at = (trend: 'up' | 'down' | 'sideways', state: object) =>
      t.trading.check({
        settings,
        state: state as Record<string, unknown>,
        now,
        feeds: feeds({ trend: async () => ({ trend, price: 100 }) }),
      });
    const flat = await at('sideways', { trend: 'up' });
    expect(flat.signal).toBeNull();
    expect(flat.note).toBe(
      "BTC's hourly trend is sideways at $100, no turn yet.",
    );
    expect((await at('up', { trend: 'up' })).signal).toBeNull();
    const turned = await at('up', { trend: 'sideways' });
    expect(turned.signal?.headline).toBe("BTC's trend turned up");
    expect(turned.state).toEqual({ trend: 'up' });
  });

  it('funding harvester fires once, and again only after funding cools', async () => {
    const t = named('funding_harvest');
    const settings = t.settle({ market: 'ETH', fundingAprPercent: 50 });
    const at = (apr: number, state: object) =>
      t.trading.check({
        settings,
        state: state as Record<string, unknown>,
        now,
        feeds: feeds({
          perp: async (name) => ({
            name,
            price: 3000,
            change24hPercent: 2,
            fundingAprPercent: apr,
          }),
        }),
      });
    const fired = await at(80, { armed: true });
    expect(fired.signal?.lines[1].value).toBe('Longs pay shorts');
    expect(fired.state).toEqual({ armed: false });
    expect((await at(80, { armed: false })).signal).toBeNull();
    expect((await at(40, { armed: false })).state).toEqual({ armed: false });
    expect((await at(20, { armed: false })).state).toEqual({ armed: true });
    const job = t.trading.job(settings, 'practice', fired.signal!);
    expect(job).toContain('open a short on ETH on paper');
  });

  it('big move fires past its move and watches from the new price', async () => {
    const t = named('move_watch');
    const settings = t.settle({ market: 'SOL', movePercent: 3 });
    const at = (p: number) =>
      t.trading.check({
        settings,
        state: { from: 100 },
        now,
        feeds: feeds({
          perp: async (name) => ({
            name,
            price: p,
            change24hPercent: null,
            fundingAprPercent: 0,
          }),
        }),
      });
    expect((await at(102)).signal).toBeNull();
    const fired = await at(96);
    expect(fired.signal?.headline).toBe('SOL moved -4.0%');
    expect(fired.state).toEqual({ from: 96 });
  });

  it('odds mover fires on the biggest moves since the last look', async () => {
    const t = named('odds_mover');
    const settings = t.settle({ topic: 'Fed', movePoints: 10 });
    const checked = await t.trading.check({
      settings,
      state: { last: { a: 0.4, b: 0.5 } },
      now,
      feeds: feeds({
        events: async () => [
          event([
            { id: 'a', p: 0.55 },
            { id: 'b', p: 0.52 },
            { id: 'c', p: 0.9 },
          ]),
        ],
      }),
    });
    expect(checked.signal?.lines).toEqual([
      { label: 'Question a?', value: '40% → 55%' },
    ]);
    expect(checked.state).toEqual({ last: { a: 0.55, b: 0.52, c: 0.9 } });
  });

  it('closing soon looks at each market once', async () => {
    const t = named('closing_soon');
    const settings = t.settle({});
    const soon = new Date(now.getTime() + 3 * 3600_000).toISOString();
    const later = new Date(now.getTime() + 3 * 86400_000).toISOString();
    const events = async () => [
      event([
        { id: 'a', p: 0.9, end: soon },
        { id: 'b', p: 0.5, end: later },
      ]),
    ];
    const first = await t.trading.check({
      settings,
      state: { seen: [] },
      now,
      feeds: feeds({ events }),
    });
    expect(first.signal?.headline).toBe('A market closes within a day');
    const again = await t.trading.check({
      settings,
      state: first.state,
      now,
      feeds: feeds({ events }),
    });
    expect(again.signal).toBeNull();
  });

  it('asks the agent with the trigger, its job and the mode', async () => {
    const t = named('perps_brief');
    const settings = t.settle({ markets: 'BTC ETH', sizeUsd: 50 });
    const { signal } = await t.trading.check({
      settings,
      state: {},
      now,
      feeds: feeds(),
    });
    const inform = tradingRequest(t, 'Desk', settings, 'inform', signal!);
    expect(inform).toContain('My playbook “Desk” (informs only) fired');
    expect(inform).toContain("Don't trade");
    const live = tradingRequest(t, 'Desk', settings, 'live', signal!);
    expect(live).toContain(
      'with my real money, within my trading rules, up to $50',
    );
  });
});

describe('opportunity digest', () => {
  const t = named('opportunity_digest');

  it('says when and what, in words', () => {
    const s = t.settle({
      times: ['evening', 'morning'],
      categories: ['Sports', ' politics ', 'sports'],
      markets: 'predictions',
      timeZone: 'Africa/Kampala',
    });
    expect(s.times).toEqual(['morning', 'evening']);
    expect(sentence(t, s)).toBe(
      'Every morning (8:00) and evening (18:00), send me the best trade opportunities in sports and politics on prediction markets.',
    );
    expect(s.categories).toEqual(['sports', 'politics']);
    expect(t.nameOf!(s)).toBe('Opportunity digest · Sports, Politics');
    expect(sentence(t, t.settle({}))).toContain('in every category on');
  });

  it("refuses categories a market doesn't have", () => {
    expect(() =>
      t.settle({ categories: ['sports', 'weather'], markets: 'perps' }),
    ).toThrow(/Perps have crypto, stocks and commodities/);
    expect(() =>
      t.settle({ categories: ['stocks'], markets: 'predictions' }),
    ).toThrow(/no stocks category/);
    expect(() => t.settle({ times: [] })).toThrow(SettingsProblem);
    expect(() =>
      t.settle({ categories: ['a', 'b', 'c', 'd', 'e', 'f'] }),
    ).toThrow(/up to 5/);
    // The old single category still reads.
    expect(t.settle({ category: 'crypto' }).categories).toEqual(['crypto']);
  });

  it('goes once at each time picked, in the user’s time zone', async () => {
    // 08:10 in Kampala (UTC+3).
    const at = new Date('2026-12-18T05:10:00Z');
    const s = t.settle({
      times: ['morning', 'noon'],
      timeZone: 'Africa/Kampala',
    });
    const first = await t.trading.check({
      settings: s,
      state: { sent: [] },
      now: at,
      feeds: feeds(),
    });
    expect(first.signal?.headline).toBe('Your morning opportunities');
    const again = await t.trading.check({
      settings: s,
      state: first.state,
      now: new Date('2026-12-18T05:40:00Z'),
      feeds: feeds(),
    });
    expect(again.signal).toBeNull();
    const nine = await t.trading.check({
      settings: s,
      state: first.state,
      now: new Date('2026-12-18T06:10:00Z'),
      feeds: feeds(),
    });
    expect(nine.signal).toBeNull();
  });

  it('catches up within two hours of its time, once a day', async () => {
    const s = t.settle({ times: ['morning'], timeZone: 'Africa/Kampala' });
    const at = (iso: string, state = { sent: [] as string[] }) =>
      t.trading.check({
        settings: s,
        state,
        now: new Date(iso),
        feeds: feeds(),
      });
    // 8:00 and 9:30 in Kampala go; 10:00 is too late.
    const first = await at('2026-12-18T05:00:00Z');
    expect(first.signal?.headline).toBe('Your morning opportunities');
    expect((await at('2026-12-18T06:30:00Z')).signal).not.toBeNull();
    expect((await at('2026-12-18T07:00:00Z')).signal).toBeNull();
    // Once sent, not again that day; the next day, again.
    const sent = first.state as { sent: string[] };
    expect((await at('2026-12-18T05:30:00Z', sent)).signal).toBeNull();
    expect((await at('2026-12-19T05:00:00Z', sent)).signal).not.toBeNull();
  });

  it('looks on the clock, whenever it was made', () => {
    const made = new Date('2026-12-18T10:37:12Z');
    const timing = t.timing(t.settle({}), made);
    expect(nextRun(timing, made)?.toISOString()).toBe(
      '2026-12-18T11:00:00.000Z',
    );
  });

  it('goes at once on a run now, without using up its time', async () => {
    // 15:10 in Kampala: not one of its times.
    const at = new Date('2026-12-18T12:10:00Z');
    const s = t.settle({ times: ['morning'], timeZone: 'Africa/Kampala' });
    const quiet = await t.trading.check({
      settings: s,
      state: { sent: [] },
      now: at,
      feeds: feeds(),
    });
    expect(quiet.signal).toBeNull();
    expect(quiet.note).toBe('It goes at 8:00, your time.');
    const forced = await t.trading.check({
      settings: s,
      state: { sent: [] },
      now: at,
      feeds: feeds(),
      force: true,
    });
    expect(forced.signal?.headline).toBe('Your noon opportunities');
    expect(forced.state).toEqual({ sent: [] });
  });

  it('asks for cards from the markets picked, and never trades', async () => {
    const both = t.settle({ categories: ['crypto', 'AI'] });
    const job = t.trading.job(both, 'inform', {
      headline: 'x',
      lines: [],
      facts: [],
    });
    expect(job).toContain(
      'hyperliquid_opportunities for the busiest crypto markets',
    );
    expect(job).toContain('prediction_opportunities in the "crypto" category');
    expect(job).toContain("Don't trade");
    expect(job).toContain('hyperliquid_markets to find markets about "ai"');
    expect(job).toContain('prediction_opportunities about "ai"');
    const sports = t.settle({ categories: ['sports'] });
    expect(t.trading.venues!(sports)).toEqual(['predictions']);
  });
});

describe('trading scope', () => {
  const scope = (mode: TradingScope['mode']): TradingScope => ({
    playbookId: 'p',
    name: 'Trend rider · BTC',
    venue: 'perps',
    venues: ['perps'],
    mode,
    maxUsd: 50,
  });
  const names = [
    'hyperliquid_candles',
    'hyperliquid_create_strategy',
    'hyperliquid_open_position',
    'hyperliquid_deposit',
    'prediction_search',
    'gmail_send',
    'request_access',
  ];

  it('reads every market, and trades only as its venue and mode allow', () => {
    expect(scopedTools(scope('inform'), names)).toEqual([
      'hyperliquid_candles',
      'prediction_search',
      'request_access',
    ]);
    expect(scopedTools(scope('practice'), names)).toEqual([
      'hyperliquid_candles',
      'hyperliquid_create_strategy',
      'prediction_search',
      'request_access',
    ]);
    expect(scopedTools(scope('live'), names)).toEqual([
      'hyperliquid_candles',
      'hyperliquid_create_strategy',
      'hyperliquid_open_position',
      'prediction_search',
      'request_access',
    ]);
    // A prediction digest's chat reads perps (/opportunities perps), never trades them.
    const digest = { ...scope('inform'), venues: ['predictions' as const] };
    expect(
      scopedTools(digest, [
        'hyperliquid_opportunities',
        'hyperliquid_open_position',
        'prediction_bet',
      ]),
    ).toEqual(['hyperliquid_opportunities']);
    const paper = { ...scope('practice'), venues: ['predictions' as const] };
    expect(
      scopedTools(paper, [
        'hyperliquid_create_strategy',
        'prediction_paper_buy',
      ]),
    ).toEqual(['prediction_paper_buy']);
  });

  it('holds each trade to the mode and size in code', () => {
    expect(() => checkTrade(null, { paper: false, usd: 1e6 })).not.toThrow();
    expect(() => checkTrade(scope('inform'), { paper: true, usd: 10 })).toThrow(
      ToolInputError,
    );
    expect(() =>
      checkTrade(scope('practice'), { paper: false, usd: 10 }),
    ).toThrow(/paper trade/);
    expect(() =>
      checkTrade(scope('practice'), { paper: true, usd: 10 }),
    ).not.toThrow();
    expect(() => checkTrade(scope('live'), { paper: false, usd: 60 })).toThrow(
      /at most \$50/,
    );
    expect(() =>
      checkTrade(scope('live'), { paper: false, usd: 50 }),
    ).not.toThrow();
  });
});
