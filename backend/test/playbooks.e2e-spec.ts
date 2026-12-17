import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AgentModels } from '../src/ai/agent-models.service.js';
import { AppModule } from '../src/app.module.js';
import {
  ChatQueue,
  type ReplyRequest,
} from '../src/conversations/chat-queue.js';
import { ChatRealtime } from '../src/conversations/chat-realtime.js';
import { SecretsService } from '../src/common/secrets/secrets.service.js';
import { Notifiers } from '../src/conversations/notifiers.js';
import {
  PlaybookQueue,
  type PlaybookDue,
} from '../src/playbooks/playbook-queue.js';
import { PlaybooksService } from '../src/playbooks/playbooks.service.js';
import { PriceFeeds, type FeedToken } from '../src/playbooks/price-feeds.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ReplyOutlets } from '../src/conversations/reply-outlets.js';
import { PlaybookTradingFeeds } from '../src/playbooks/trading-feeds.js';
import { tradingScope } from '../src/playbooks/trading-scope.js';

interface Playbook {
  id: string;
  name: string;
  sentence: string;
  status: string;
  mode: string;
  nextRunAt: string | null;
  conversationId: string | null;
  lastEvent: { kind: string; text: string } | null;
}

// Playbooks: the catalog, starting one (practice), its runs at (fake) real
// prices, their reports in its conversation, pausing, resuming and stopping.
describe('Playbooks (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let playbooks: PlaybooksService;
  const emails: string[] = [];
  const planned: PlaybookDue[] = [];
  const changed: { playbookId: string; version: number }[] = [];
  const pushed: { conversationId: string; parts: unknown[] }[] = [];
  /** The prices the fake feed answers; set per test. */
  const price: Record<FeedToken, number> = { ETH: 2000, BTC: 60000, SOL: 100 };
  let feedDown = false;
  /** The hourly trend the fake trading feed answers. */
  let trend: 'up' | 'down' | 'sideways' = 'sideways';
  /** Agent replies asked for (follow-ups): recorded, not run. */
  const replies: ReplyRequest[] = [];

  const http = () => request(app.getHttpServer());

  async function account(label: string) {
    const email = `${label}-${randomUUID()}@test.local`;
    emails.push(email);
    const { body } = await http()
      .post('/auth/register')
      .send({ email, password: 'password123' })
      .expect(201);
    const token = body.accessToken as string;
    const orgs = await http()
      .get('/organisations')
      .auth(token, { type: 'bearer' });
    const orgId = orgs.body[0].id as string;
    const agents = await http()
      .get(`/organisations/${orgId}/agents`)
      .auth(token, { type: 'bearer' });
    const base = `/organisations/${orgId}/playbooks`;
    return {
      email,
      agentId: agents.body[0].id as string,
      get: (path = '') =>
        http().get(`${base}${path}`).auth(token, { type: 'bearer' }),
      post: (body: object, path = '') =>
        http()
          .post(`${base}${path}`)
          .auth(token, { type: 'bearer' })
          .send(body),
      patch: (path: string, body: object) =>
        http()
          .patch(`${base}${path}`)
          .auth(token, { type: 'bearer' })
          .send(body),
      delete: (path: string) =>
        http().delete(`${base}${path}`).auth(token, { type: 'bearer' }),
    };
  }

  /** Its latest planned run, as Inngest would run it. */
  const latest = (id: string) =>
    planned.filter((p) => p.playbookId === id).at(-1)!;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async (conversationId: string, s: { parts: unknown[] }) => {
          pushed.push({ conversationId, parts: s.parts });
        },
        publishRun: async () => undefined,
        replyStarted: () => undefined,
      })
      .overrideProvider(AgentModels)
      .useValue({
        forAgent: async () => ({
          model: new FakeModel(() => 'Posted.', { modelId: 'fake-model' }),
          provider: 'ANTHROPIC',
          modelId: 'fake-model',
        }),
        fallbacksFor: async () => [],
      })
      .overrideProvider(ChatQueue)
      .useValue({
        enqueue: async (req: ReplyRequest) => {
          replies.push(req);
        },
      })
      .overrideProvider(PlaybookQueue)
      .useValue({
        plan: async (due: PlaybookDue) => {
          planned.push(due);
        },
        changed: async (playbookId: string, version: number) => {
          changed.push({ playbookId, version });
        },
      })
      .overrideProvider(PriceFeeds)
      .useValue({
        prices: async (tokens: FeedToken[]) => {
          if (feedDown) throw new Error('feed down');
          // A token with no price: its feed is stale, so it isn't in the map.
          return new Map(
            tokens
              .filter((t) => price[t] !== undefined)
              .map((t) => [t, { token: t, usd: price[t], at: '' }]),
          );
        },
      })
      .overrideProvider(PlaybookTradingFeeds)
      .useValue({
        perp: async (name: string) => ({
          name,
          price: 60000,
          change24hPercent: 1,
          fundingAprPercent: 10,
        }),
        trend: async () => ({ trend, price: 60000 }),
        events: async () => [],
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    playbooks = app.get(PlaybooksService);
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('lists the catalog', async () => {
    const me = await account('playbooks-catalog');
    const { body } = await me.get('/catalog').expect(200);
    expect(body.map((p: { key: string }) => p.key)).toEqual([
      'weekly_buy',
      'safety_net',
      'morning_brief',
      'price_check',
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
    expect(body[0].fields[0]).toMatchObject({ key: 'weekday', default: 1 });
  });

  it('runs a weekly buy in practice, within its monthly budget', async () => {
    const me = await account('playbooks-weekly');
    const settings = {
      weekday: 1,
      time: '09:00',
      amountUsd: 50,
      token: 'ETH',
      monthlyBudgetUsd: 100,
      timeZone: 'Africa/Lagos',
    };
    // Refused with why.
    for (const [body, message] of [
      [{ template: 'nope', settings }, "That playbook doesn't exist."],
      [
        { template: 'weekly_buy', settings: { ...settings, amountUsd: 0 } },
        'The amount must be at least 1.',
      ],
      [
        {
          template: 'weekly_buy',
          settings: { ...settings, monthlyBudgetUsd: 10 },
        },
        'The monthly budget must cover at least one buy.',
      ],
      [
        { template: 'weekly_buy', settings: { ...settings, token: 'DOGE' } },
        'Pick the token: ETH, BTC, SOL.',
      ],
    ] as const) {
      const res = await me.post({ agentId: me.agentId, ...body }).expect(400);
      expect(res.body.message).toBe(message);
    }
    const stranger = await account('playbooks-stranger');
    await me
      .post({ agentId: stranger.agentId, template: 'weekly_buy', settings })
      .expect(404);

    const { body: made } = (await me
      .post({ agentId: me.agentId, template: 'weekly_buy', settings })
      .expect(201)) as { body: Playbook };
    expect(made).toMatchObject({
      name: 'Weekly buy',
      sentence: 'Every Monday at 09:00, buy $50 of ETH, up to $100 a month.',
      mode: 'practice',
      status: 'active',
      conversationId: null,
    });
    // Next Monday 09:00 in Lagos (08:00 UTC).
    const next = new Date(made.nextRunAt!);
    expect(next.getUTCDay()).toBe(1);
    expect(next.getUTCHours()).toBe(8);
    expect(latest(made.id).at).toBe(made.nextRunAt);

    // Its first run buys at the price, reports, and plans the next week.
    price.ETH = 2000;
    const due = latest(made.id);
    const after = await playbooks.due(due);
    expect(after?.at).toBe(
      new Date(next.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
    );
    const { body: listed } = (await me.get().expect(200)) as {
      body: Playbook[];
    };
    expect(listed[0].lastEvent).toMatchObject({ kind: 'bought' });
    const conversationId = listed[0].conversationId!;
    const messages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { seq: 'asc' },
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: 'ASSISTANT', status: 'DONE' });
    const parts = messages[0].parts as {
      type: string;
      text?: string;
      data?: { title: string; mode: string };
    }[];
    expect(parts[0].text).toContain('bought 0.025 ETH for $50 at $2,000');
    expect(parts[1]).toMatchObject({
      type: 'data-playbook',
      data: { title: 'Bought 0.025 ETH', mode: 'practice' },
    });
    expect(pushed.at(-1)?.conversationId).toBe(conversationId);
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    expect(conversation?.title).toBe('Weekly buy');

    // The second buy, same month: at a higher price, the total is up.
    price.ETH = 2500;
    await playbooks.due(after!);
    // A third would go over $100 this month: skipped.
    const row = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    const state = row.state as { month: string; units: number };
    expect(state.units).toBeCloseTo(0.025 + 0.02);
    await playbooks.due({ ...after!, at: new Date().toISOString() });
    const events = await me.get(`/${made.id}/events`).expect(200);
    expect(events.body.map((e: { kind: string }) => e.kind)).toEqual([
      'skipped',
      'bought',
      'bought',
    ]);
    expect(events.body[0].text).toContain('$100 monthly budget');

    // A stale run (planned before a change) does nothing.
    await me.patch(`/${made.id}`, { paused: true }).expect(200);
    expect(await playbooks.due(after!)).toBeNull();
    expect(changed.at(-1)).toMatchObject({ playbookId: made.id });

    // Resumed: planned again. Stopped: gone, its conversation stays.
    const { body: resumed } = await me
      .patch(`/${made.id}`, { paused: false })
      .expect(200);
    expect(resumed.status).toBe('active');
    expect(latest(made.id).version).toBe(row.version + 2);
    await me.delete(`/${made.id}`).expect(204);
    expect((await me.get().expect(200)).body).toEqual([]);
    expect(
      await prisma.conversation.count({ where: { id: conversationId } }),
    ).toBe(1);
  });

  it('a safety net stays quiet until its line, then reports once and stops', async () => {
    const me = await account('playbooks-safety');
    price.SOL = 100;
    const { body: made } = (await me
      .post({
        agentId: me.agentId,
        template: 'safety_net',
        settings: { token: 'SOL', dropPercent: 10 },
      })
      .expect(201)) as { body: Playbook };
    expect(made.sentence).toBe(
      'If SOL falls 10% below today’s price, sell it all.',
    );
    // Above the line ($90): nothing said, the next check planned.
    price.SOL = 95;
    const next = await playbooks.due(latest(made.id));
    expect(next).not.toBeNull();
    expect((await me.get().expect(200)).body[0].conversationId).toBeNull();
    // Past it: one alert, and it's done.
    price.SOL = 88;
    expect(await playbooks.due(next!)).toBeNull();
    const { body } = (await me.get().expect(200)) as { body: Playbook[] };
    expect(body[0]).toMatchObject({ status: 'done', nextRunAt: null });
    expect(body[0].lastEvent?.text).toContain('SOL fell to $88');
    // Resumed: it watches from today's price.
    await me.patch(`/${made.id}`, { paused: false }).expect(200);
    const row = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(row.state).toMatchObject({ fromPrice: 88 });
  });

  it('a morning brief compares with yesterday, and says when prices are down', async () => {
    const me = await account('playbooks-brief');
    const { body: made } = (await me
      .post({
        agentId: me.agentId,
        template: 'morning_brief',
        settings: {
          tokens: ['ETH', 'BTC'],
          time: '08:00',
          moveAlertPercent: 5,
          timeZone: 'UTC',
        },
      })
      .expect(201)) as { body: Playbook };
    price.ETH = 2000;
    price.BTC = 60000;
    const second = await playbooks.due(latest(made.id));
    price.ETH = 2200;
    price.BTC = 60600;
    const third = await playbooks.due(second!);
    feedDown = true;
    await playbooks.due(third!);
    feedDown = false;
    const { body } = await me.get(`/${made.id}/events`).expect(200);
    expect(body.map((e: { kind: string }) => e.kind)).toEqual([
      'failed',
      'brief',
      'brief',
    ]);
    expect(body[1].text).toBe(
      'Good morning. ETH $2,200 (+10.0%), BTC $60,600 (+1.0%) since yesterday. Big moves: ETH +10.0%.',
    );
    const conversationId = (await me.get().expect(200)).body[0].conversationId;
    const last = await prisma.message.findFirst({
      where: { conversationId },
      orderBy: { seq: 'desc' },
    });
    expect((last!.parts as { text?: string }[])[0].text).toContain(
      "couldn't read the ETH and BTC prices",
    );
  });

  it('builds a playbook of your own, and runs it', async () => {
    const me = await account('playbooks-custom');
    const definition = {
      trigger: {
        kind: 'schedule',
        repeat: 'weekly',
        days: [5, 1],
        time: '07:30',
      },
      conditions: [{ token: 'ETH', op: 'below', usd: 3000 }],
      action: { kind: 'buy', token: 'ETH', amountUsd: 40 },
      monthlyBudgetUsd: 200,
      after: 'keep',
      timeZone: 'UTC',
    };
    // Refused with why.
    for (const [def, message] of [
      [
        { ...definition, monthlyBudgetUsd: null },
        'A playbook that buys again and again needs a monthly budget.',
      ],
      [
        {
          ...definition,
          trigger: { kind: 'schedule', repeat: 'weekly', time: '07:30' },
        },
        'Pick the days it runs.',
      ],
      [
        { ...definition, action: { kind: 'sell', token: 'ETH', percent: 0 } },
        'How much to sell must be from 1 to 100.',
      ],
      [
        { ...definition, conditions: [{ token: 'DOGE', op: 'below', usd: 1 }] },
        "Pick the condition's token: ETH, BTC, SOL.",
      ],
    ] as const) {
      const res = await me
        .post({ name: 'Dip buyer', definition: def }, '/custom')
        .expect(400);
      expect(res.body.message).toBe(message);
    }
    const { body: own } = await me
      .post({ name: 'Dip buyer', definition }, '/custom')
      .expect(201);
    expect(own).toMatchObject({
      name: 'Dip buyer',
      category: 'invest',
      sentence:
        'Every Monday and Friday at 07:30, if ETH is below $3,000, buy $40 of ETH. Up to $200 a month.',
    });
    expect(own.key).toBe(`custom:${own.custom.id}`);
    const catalog = (await me.get('/catalog').expect(200)).body;
    expect(catalog.at(-1).key).toBe(own.key);
    // Someone else's isn't theirs to start.
    const stranger = await account('playbooks-custom-stranger');
    await stranger
      .post({ agentId: stranger.agentId, template: own.key })
      .expect(404);

    const { body: made } = (await me
      .post({ agentId: me.agentId, template: own.key })
      .expect(201)) as { body: Playbook & { customId: string } };
    expect(made).toMatchObject({
      name: 'Dip buyer',
      customId: own.custom.id,
      sentence: own.sentence,
    });
    // ETH above its condition: skipped, said why.
    price.ETH = 3100;
    const next = await playbooks.due(latest(made.id));
    price.ETH = 2500;
    await playbooks.due(next!);
    const events = (await me.get(`/${made.id}/events`).expect(200)).body;
    expect(events.map((e: { kind: string }) => e.kind)).toEqual([
      'bought',
      'skipped',
    ]);
    expect(events[1].text).toBe(
      'Skipped Dip buyer this time: ETH is $3,100, not below $3,000.',
    );

    // Editing it changes only new ones; deleting it leaves this running.
    await me.patch(`/custom/${own.custom.id}`, { name: 'Renamed' }).expect(200);
    expect((await me.get().expect(200)).body[0].name).toBe('Dip buyer');
    await me.delete(`/custom/${own.custom.id}`).expect(204);
    expect((await me.get().expect(200)).body[0]).toMatchObject({
      id: made.id,
      status: 'active',
      customId: null,
    });
  });

  it('a price-watching playbook acts once per move, or once and stops', async () => {
    const me = await account('playbooks-watch');
    const { body: own } = await me
      .post(
        {
          name: 'BTC above 70k',
          definition: {
            trigger: {
              kind: 'price',
              token: 'BTC',
              move: 'above',
              value: 70000,
            },
            conditions: [],
            action: { kind: 'alert', note: 'Time to look at BTC.' },
            after: 'keep',
            timeZone: 'UTC',
          },
        },
        '/custom',
      )
      .expect(201);
    expect(own.sentence).toBe(
      'When BTC goes above $70,000, tell me: “Time to look at BTC.”',
    );
    const { body: made } = await me
      .post({ agentId: me.agentId, template: own.key })
      .expect(201);
    let due = latest(made.id);
    for (const p of [69000, 71000, 72000, 69000, 71000]) {
      price.BTC = p;
      due = (await playbooks.due(due))!;
    }
    const events = (await me.get(`/${made.id}/events`).expect(200)).body;
    // Went over twice: told twice, not on every check above.
    expect(events.map((e: { text: string }) => e.text)).toEqual([
      'BTC is $71,000. Time to look at BTC.',
      'BTC is $71,000. Time to look at BTC.',
    ]);

    // Falls 10% from the start, sell half, then stop.
    price.SOL = 100;
    const { body: stopper } = await me
      .post(
        {
          name: 'SOL stop',
          definition: {
            trigger: { kind: 'price', token: 'SOL', move: 'falls', value: 10 },
            conditions: [],
            action: { kind: 'sell', token: 'SOL', percent: 50 },
            after: 'stop',
            timeZone: 'UTC',
          },
        },
        '/custom',
      )
      .expect(201);
    const { body: started } = await me
      .post({ agentId: me.agentId, template: stopper.key })
      .expect(201);
    price.SOL = 89;
    expect(await playbooks.due(latest(started.id))).toBeNull();
    const list = (await me.get().expect(200)).body as Playbook[];
    const stopped = list.find((p) => p.id === started.id)!;
    expect(stopped.status).toBe('done');
    expect(stopped.lastEvent?.text).toBe(
      "SOL is $89 (-11.0% from $100). Practice: live, I'd sell 50% of your SOL now, at $89. This playbook has done its job and stopped.",
    );
  });

  it('a price check runs every few minutes, and can be run now to test it', async () => {
    const me = await account('playbooks-check');
    await me
      .post({
        agentId: me.agentId,
        template: 'price_check',
        settings: { everyMinutes: 4, tokens: ['ETH'] },
      })
      .expect(400);
    const { body: made } = (await me
      .post({
        agentId: me.agentId,
        template: 'price_check',
        settings: { everyMinutes: 5, tokens: ['ETH', 'SOL'] },
      })
      .expect(201)) as { body: Playbook };
    expect(made.sentence).toBe(
      'Every 5 minutes, tell me the price of ETH and SOL.',
    );
    // Its first run comes 5 minutes from when it started.
    const wait = new Date(made.nextRunAt!).getTime() - Date.now();
    expect(wait).toBeGreaterThan(4 * 60_000);
    expect(wait).toBeLessThanOrEqual(5 * 60_000);

    // Run now: reported in its chat at once; its timetable stays as it was.
    price.ETH = 2000;
    price.SOL = 100;
    const first = await me.post({}, `/${made.id}/run`).expect(200);
    expect(first.body).toMatchObject({
      reported: true,
      text: 'ETH $2,000, SOL $100.',
      playbook: { nextRunAt: made.nextRunAt },
    });
    expect(first.body.playbook.conversationId).not.toBeNull();
    price.ETH = 2100;
    const second = await me.post({}, `/${made.id}/run`).expect(200);
    expect(second.body.text).toBe(
      'ETH $2,100 (+5.0%), SOL $100 (+0.0%) since the last check.',
    );
    // And when Inngest runs it, it plans the one after, 5 minutes on.
    const due = latest(made.id);
    const next = await playbooks.due(due);
    expect(new Date(next!.at).getTime() - new Date(due.at).getTime()).toBe(
      5 * 60_000,
    );

    // A watch with nothing to say says it checked; a stranger can't run it.
    const { body: net } = await me
      .post({
        agentId: me.agentId,
        template: 'safety_net',
        settings: { token: 'ETH', dropPercent: 20 },
      })
      .expect(201);
    const quiet = await me.post({}, `/${net.id}/run`).expect(200);
    expect(quiet.body).toMatchObject({
      reported: false,
      text: 'Checked just now: nothing to act on yet.',
    });
    const stranger = await account('playbooks-check-stranger');
    await stranger.post({}, `/${made.id}/run`).expect(404);
  });

  it('renames a playbook, and runs a price check at any interval', async () => {
    const me = await account('playbooks-rename');
    // Every 10 minutes: any whole number from 5 to a week works.
    const { body: made } = await me
      .post({
        agentId: me.agentId,
        template: 'price_check',
        settings: { everyMinutes: 10, tokens: ['ETH'] },
        name: '  My   ETH watch ',
      })
      .expect(201);
    expect(made).toMatchObject({
      name: 'My ETH watch',
      renamed: true,
      sentence: 'Every 10 minutes, tell me the price of ETH.',
    });
    for (const everyMinutes of [4, 7.5, 20_000])
      expect(
        (
          await me
            .patch(`/${made.id}`, { settings: { everyMinutes } })
            .expect(400)
        ).body.message,
      ).toBe(
        'Pick how often in whole minutes, from every 5 minutes to once a week.',
      );
    const { body: daily } = await me
      .patch(`/${made.id}`, { settings: { everyMinutes: 1440 } })
      .expect(200);
    expect(daily.sentence).toBe('Every day, tell me the price of ETH.');
    // Its reports go by the new name; empty puts the playbook's own back.
    price.ETH = 2000;
    await me.post({}, `/${made.id}/run`).expect(200);
    const report = await prisma.message.findFirst({
      where: {
        conversationId: (await me.get().expect(200)).body[0].conversationId,
      },
      orderBy: { seq: 'desc' },
    });
    expect(
      (report!.parts as { type: string; data?: { name: string } }[]).find(
        (part) => part.type === 'data-playbook',
      )!.data!.name,
    ).toBe('My ETH watch');
    const { body: reset } = await me
      .patch(`/${made.id}`, { name: '' })
      .expect(200);
    expect(reset).toMatchObject({ name: 'Price check', renamed: false });
  });

  it('a price check reports the prices it could read; one that acts skips without them all', async () => {
    const me = await account('playbooks-partial');
    const { body: check } = await me
      .post({
        agentId: me.agentId,
        template: 'price_check',
        settings: { everyMinutes: 60, tokens: ['ETH', 'SOL'] },
      })
      .expect(201);
    const { body: net } = await me
      .post({
        agentId: me.agentId,
        template: 'safety_net',
        settings: { token: 'ETH', dropPercent: 20 },
      })
      .expect(201);
    const sol = price.SOL;
    const eth = price.ETH;
    try {
      // SOL's feed is stale: ETH is still told, and SOL said.
      delete (price as Partial<typeof price>).SOL;
      price.ETH = 2000;
      const told = await me.post({}, `/${check.id}/run`).expect(200);
      expect(told.body).toMatchObject({
        reported: true,
        failed: false,
        text: "ETH $2,000. I couldn't read the SOL price just now.",
      });
      // With SOL back, it's compared with its last price (still kept).
      price.SOL = 100;
      price.ETH = 2200;
      const again = await me.post({}, `/${check.id}/run`).expect(200);
      expect(again.body.text).toBe(
        'ETH $2,200 (+10.0%), SOL $100 since the last check.',
      );
      // A safety net acts on its price, so without it it skips, and says why.
      delete (price as Partial<typeof price>).ETH;
      const skipped = await me.post({}, `/${net.id}/run`).expect(200);
      expect(skipped.body).toMatchObject({
        failed: true,
        text: "Couldn't read the ETH price just now. Try again in a moment.",
      });
    } finally {
      price.SOL = sol;
      price.ETH = eth;
    }
  });

  it('runs its steps after each report: Telegram passes it on, the agent does the rest', async () => {
    const me = await account('playbooks-steps');
    const check = {
      agentId: me.agentId,
      template: 'price_check',
      settings: { everyMinutes: 60, tokens: ['ETH'] },
    };
    // Not connected: refused, with what to do.
    const refused = await me
      .post({
        ...check,
        steps: [{ app: 'gmail', instruction: 'Email it to me.' }],
      })
      .expect(400);
    expect(refused.body.message).toBe(
      "Gmail isn't set up yet. Set it up in Apps first.",
    );
    // Gmail connected, and a paired Telegram (faked): both offered.
    const user = await prisma.user.findFirstOrThrow({
      where: { email: me.email },
    });
    await prisma.connection.create({
      data: {
        userId: user.id,
        provider: 'google',
        accountEmail: 'me@example.com',
        scopes: ['https://www.googleapis.com/auth/gmail.send'],
        encryptedRefreshToken: app.get(SecretsService).encrypt('refresh-1'),
        encryptedAccessToken: app.get(SecretsService).encrypt('access-1'),
        accessTokenExpiresAt: new Date(Date.now() + 3e6),
      },
    });
    const sent: { userId: string; text: string }[] = [];
    app.get(Notifiers).register('telegram', {
      name: 'Telegram',
      ready: async () => true,
      send: async (userId, _org, text) => {
        sent.push({ userId, text });
      },
    });
    expect((await me.get('/apps').expect(200)).body).toEqual([
      { key: 'gmail', name: 'Gmail', direct: false, tools: true, ready: true },
      {
        key: 'telegram',
        name: 'Telegram',
        direct: true,
        tools: false,
        ready: true,
      },
      // Not paired yet: offered, to set up in Apps first.
      { key: 'slack', name: 'Slack', direct: true, tools: true, ready: false },
    ]);
    expect(
      (
        await me
          .post({ ...check, steps: [{ app: 'slack', instruction: '' }] })
          .expect(400)
      ).body.message,
    ).toBe("Slack isn't set up yet. Set it up in Apps first.");
    // An app the agent has tools for needs saying what to do; Telegram doesn't take it.
    expect(
      (
        await me
          .post({ ...check, steps: [{ app: 'gmail', instruction: ' ' }] })
          .expect(400)
      ).body.message,
    ).toBe('Say what to do with Gmail after each report.');
    expect(
      (
        await me
          .post({ ...check, steps: [{ app: 'telegram', instruction: 'Hi' }] })
          .expect(400)
      ).body.message,
    ).toBe('Telegram just gets the report: leave what to do with it empty.');
    const { body: made } = await me
      .post({
        ...check,
        steps: [
          { app: 'telegram', instruction: '' },
          { app: 'gmail', instruction: '  Email it to my accountant.  ' },
        ],
      })
      .expect(201);
    expect(made.steps).toEqual([
      { app: 'telegram', instruction: '' },
      { app: 'gmail', instruction: 'Email it to my accountant.' },
    ]);
    price.ETH = 2000;
    replies.length = 0;
    await me.post({}, `/${made.id}/run`).expect(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toBe(
      'Price check (practice)\nETH $2,000.\nETH: $2,000',
    );
    // The agent was asked, in the playbook's chat, as the user.
    expect(replies).toHaveLength(1);
    const chatId = (await me.get().expect(200)).body[0]
      .conversationId as string;
    const asked = await prisma.message.findFirst({
      where: { conversationId: chatId, role: 'USER' },
    });
    expect((asked!.parts as { text: string }[])[0].text).toBe(
      'After its report, the playbook “Price check” asks you to:\n1. With Gmail: Email it to my accountant.\n\nThe report: ETH $2,000.',
    );
    // No steps: neither happens.
    await me.patch(`/${made.id}`, { steps: [] }).expect(200);
    replies.length = 0;
    await prisma.conversation.update({
      where: { id: chatId },
      data: { answeringUntil: null, runningSince: null },
    });
    await me.post({}, `/${made.id}/run`).expect(200);
    expect(sent).toHaveLength(1);
    expect(replies).toHaveLength(0);
  });

  it('a trading playbook watches in code, and asks the agent when its trigger fires', async () => {
    const me = await account('playbooks-trading');
    trend = 'sideways';
    // Live needs the agent's trading rules first.
    const live = await me
      .post({
        agentId: me.agentId,
        template: 'trend_rider',
        mode: 'live',
        settings: { market: 'btc' },
      })
      .expect(400);
    expect(live.body.message).toMatch(/trading rules first/);

    const { body: made } = (await me
      .post({
        agentId: me.agentId,
        template: 'trend_rider',
        mode: 'inform',
        settings: { market: 'btc', sizeUsd: 40, timeZone: 'UTC' },
      })
      .expect(201)) as { body: Playbook & { venue: string; modes: string[] } };
    expect(made).toMatchObject({
      name: 'Trend rider · BTC',
      mode: 'inform',
      venue: 'perps',
      modes: ['inform', 'practice', 'live'],
    });

    // Its chat is held to it in code.
    const row = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(await tradingScope(prisma, row.conversationId)).toMatchObject({
      mode: 'inform',
      venue: 'perps',
      maxUsd: 40,
    });

    // No turn: a quiet check, no report, the agent isn't asked.
    const asked = replies.length;
    await playbooks.due(latest(made.id));
    expect(replies).toHaveLength(asked);
    expect(
      await prisma.message.count({
        where: { conversationId: row.conversationId },
      }),
    ).toBe(0);

    // The trend turns up: it says so in its chat and asks the agent there.
    trend = 'up';
    await playbooks.due(latest(made.id));
    expect(replies).toHaveLength(asked + 1);
    const messages = await prisma.message.findMany({
      where: { conversationId: row.conversationId },
      orderBy: { createdAt: 'asc' },
    });
    const texts = messages.map((m) =>
      (m.parts as { type: string; text?: string }[])
        .flatMap((p) => (p.type === 'text' ? [p.text] : []))
        .join(' '),
    );
    expect(texts[0]).toContain("BTC's trend turned up. I'm taking a look.");
    expect(texts[1]).toContain(
      'My playbook “Trend rider · BTC” (informs only) fired',
    );
    expect(texts[1]).toContain("Don't trade");

    // Switched to paper: watched afresh, held to paper.
    const { body: paper } = await me
      .patch(`/${made.id}`, { mode: 'practice' })
      .expect(200);
    expect(paper.mode).toBe('practice');
    expect(await tradingScope(prisma, row.conversationId)).toMatchObject({
      mode: 'practice',
    });
  });

  it('an opportunity digest informs only, at the times picked', async () => {
    const me = await account('playbooks-digest');
    const { body: made } = await me
      .post({
        agentId: me.agentId,
        template: 'opportunity_digest',
        settings: {
          times: ['morning', 'evening'],
          categories: ['sports'],
          markets: 'both',
          timeZone: 'UTC',
        },
      })
      .expect(201);
    expect(made).toMatchObject({
      name: 'Opportunity digest · Sports',
      mode: 'inform',
      modes: ['inform'],
      venue: 'both',
      sentence:
        'Every morning (8:00) and evening (18:00), send me the best trade opportunities in sports on perps and prediction markets.',
    });
    // Sports have no perps: its chat gets prediction markets only.
    const row = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(await tradingScope(prisma, row.conversationId)).toMatchObject({
      mode: 'inform',
      venues: ['predictions'],
    });
    await me.patch(`/${made.id}`, { mode: 'live' }).expect(400);
  });

  it("a digest runs now, and its agent's answer goes on to Telegram", async () => {
    const me = await account('playbooks-digest-telegram');
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: me.email },
    });
    const sent: string[] = [];
    app.get(Notifiers).register('telegram', {
      name: 'Telegram',
      ready: async (userId) => userId === user.id,
      send: async (_u, _o, text) => {
        sent.push(text);
      },
    });
    const { body: made } = await me
      .post({
        agentId: me.agentId,
        template: 'opportunity_digest',
        settings: { times: ['morning'], categories: ['crypto'] },
        steps: [{ app: 'telegram', instruction: '' }],
      })
      .expect(201);
    const asked = replies.length;
    const { body: ran } = await me.post({}, `/${made.id}/run`).expect(200);
    expect(ran.reported).toBe(true);
    expect(replies).toHaveLength(asked + 1);
    // The alert stays in the chat; Telegram waits for the answer.
    expect(sent).toHaveLength(0);
    const row = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    const request = await prisma.message.findFirstOrThrow({
      where: { conversationId: row.conversationId, role: 'USER' },
    });
    expect((row.state as { asked?: string }).asked).toBe(request.id);
    expect(JSON.stringify(request.parts)).toContain(
      'also sent to me on Telegram',
    );
    const [alert, answer] = await prisma.message.findMany({
      where: { conversationId: row.conversationId, role: 'ASSISTANT' },
      orderBy: { createdAt: 'asc' },
    });
    await prisma.message.update({
      where: { id: answer.id },
      data: {
        parts: [{ type: 'text', text: 'BTC: a dip to buy near 60,000.' }],
      },
    });
    const outlets = app.get(ReplyOutlets);
    const written = (messageId: string) =>
      outlets.written({ conversationId: row.conversationId, messageId });
    await written(answer.id);
    expect(sent).toEqual([
      'Opportunity digest · Crypto\nBTC: a dip to buy near 60,000.',
    ]);
    // Its own alert card, and its request, aren't answers.
    await written(alert.id);
    await written(request.id);
    expect(sent).toHaveLength(1);
    const say = (role: 'USER' | 'ASSISTANT', text: string) =>
      prisma.message.create({
        data: {
          conversationId: row.conversationId,
          role,
          status: 'DONE',
          parts: [{ type: 'text', text }],
        },
      });
    // A follow-up (after an approval) answers it too.
    await written((await say('ASSISTANT', 'Bought 0.01 BTC.')).id);
    expect(sent.at(-1)).toBe(
      'Opportunity digest · Crypto\nBTC: a dip to buy near 60,000.'.replace(
        /\n.*/,
        '\nBought 0.01 BTC.',
      ),
    );
    // The user's own question there, answered: stays in the chat.
    await say('USER', 'Why BTC?');
    await written((await say('ASSISTANT', 'Because…')).id);
    expect(sent).toHaveLength(2);
    // And the next check keeps what it asked, for answers still coming.
    await playbooks.due(latest(made.id));
    const after = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect((after.state as { asked?: string }).asked).toBe(request.id);
  });

  it('starts again a playbook whose runs stopped coming', async () => {
    const me = await account('playbooks-sweep');
    const { body: made } = await me
      .post({
        agentId: me.agentId,
        template: 'opportunity_digest',
        settings: { times: ['morning'], categories: ['crypto'] },
      })
      .expect(201);
    // The half-hourly look is on the clock: :00 or :30.
    const row = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(row.nextRunAt!.getTime() % (30 * 60_000)).toBe(0);
    const mine = () => planned.filter((d) => d.playbookId === made.id);
    const count = mine().length;
    const now = new Date();
    // On time, or a little late: left alone.
    await prisma.playbook.update({
      where: { id: made.id },
      data: { nextRunAt: new Date(now.getTime() - 5 * 60_000) },
    });
    await playbooks.sweep(now);
    expect(mine()).toHaveLength(count);
    // Its run never came (20 minutes on): it runs now, as a new version.
    await prisma.playbook.update({
      where: { id: made.id },
      data: { nextRunAt: new Date(now.getTime() - 20 * 60_000) },
    });
    await playbooks.sweep(now);
    const swept = await prisma.playbook.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(swept.version).toBe(row.version + 1);
    expect(mine().at(-1)).toEqual({
      playbookId: made.id,
      version: swept.version,
      at: now.toISOString(),
    });
    expect(changed.at(-1)).toEqual({
      playbookId: made.id,
      version: swept.version,
    });
    // The old chain, if it does wake up, finds itself stale.
    expect(
      await playbooks.due({
        playbookId: made.id,
        version: row.version,
        at: now.toISOString(),
      }),
    ).toBeNull();
    // Missed by hours: it waits for its next time instead.
    await prisma.playbook.update({
      where: { id: made.id },
      data: { nextRunAt: new Date(now.getTime() - 5 * 3600_000) },
    });
    await playbooks.sweep(now);
    expect(new Date(mine().at(-1)!.at).getTime()).toBeGreaterThan(
      now.getTime(),
    );
    // Paused ones aren't touched.
    await me.patch(`/${made.id}`, { paused: true }).expect(200);
    const before = mine().length;
    await playbooks.sweep(new Date(now.getTime() + 86_400_000));
    expect(mine()).toHaveLength(before);
  });
});
