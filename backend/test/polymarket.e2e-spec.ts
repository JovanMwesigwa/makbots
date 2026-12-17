import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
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
import {
  ReplyRunner,
  type ReplySteps,
} from '../src/conversations/reply-runner.js';
import type {
  GammaEvent,
  GammaMarket,
} from '../src/integrations/polymarket/polymarket-markets.js';
import type { BookLevel } from '../src/integrations/predictions/prediction-markets.js';
import type { LimitlessMarket } from '../src/integrations/limitless/limitless-markets.js';
import { LimitlessApi } from '../src/integrations/limitless/limitless.api.js';
import { PolymarketApi } from '../src/integrations/polymarket/polymarket.api.js';
import {
  PredictionSettleQueue,
  type SettleCheck,
} from '../src/integrations/predictions/prediction-settle-queue.js';
import { Predictions } from '../src/integrations/predictions/predictions.service.js';
import { LIMITLESS_ON } from '../src/integrations/predictions/prediction-permissions.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

interface Part {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}
interface Message {
  id: string;
  role: string;
  parts: Part[];
  metadata: { status: string };
}

const APP_ID = 'user-privy-app-pm';
const APP_SECRET = 'privy_app_secret_users_own_pm_1234';
const ADDRESS = '0x2222222222222222222222222222222222222222';

/** Polymarket, faked: one Fed event with two markets; its order books and history. */
const fed = (over: Partial<GammaMarket> = {}): GammaMarket => ({
  id: '101',
  question: 'Will the Fed cut rates in March?',
  slug: 'fed-cut-march',
  outcomes: '["Yes", "No"]',
  outcomePrices: '["0.6", "0.4"]',
  clobTokenIds: '["yes-101", "no-101"]',
  volume: '250000',
  volume24hr: 12000,
  liquidityNum: 40000,
  endDate: '2027-03-20T00:00:00Z',
  closed: false,
  groupItemTitle: 'Cut',
  ...over,
});
let market = fed();
const hold = fed({
  id: '102',
  question: 'Will the Fed hold rates in March?',
  slug: 'fed-hold-march',
  outcomePrices: '["0.35", "0.65"]',
  clobTokenIds: '["yes-102", "no-102"]',
  groupItemTitle: 'Hold',
});
const books: Record<string, { bids: BookLevel[]; asks: BookLevel[] }> = {};

class FakePolymarketApi {
  asked: string[] = [];
  async search(query: string): Promise<GammaEvent[]> {
    this.asked.push(query);
    return [
      {
        id: '9',
        slug: 'fed-march',
        title: 'Fed decision in March?',
        volume: 500000,
        volume24hr: 20000,
        markets: [hold, market],
      },
    ];
  }
  trending(limit: number, tag?: string) {
    this.trendingAsked.push({ limit, tag });
    return this.search('');
  }
  trendingAsked: { limit: number; tag?: string }[] = [];
  async market(id: string) {
    if (id === market.id) return market;
    if (id === hold.id) return hold;
    throw new Error('no such market');
  }
  async book(tokenId: string) {
    return books[tokenId] ?? { bids: [], asks: [] };
  }
  async history() {
    return [
      { timestamp: 1_800_000_000, price: 0.5 },
      { timestamp: 1_800_003_600, price: 0.6 },
    ];
  }
}
const api = new FakePolymarketApi();

/** Limitless, faked: one BTC market, its (Yes) order book in millionths of a share. */
const btc: LimitlessMarket = {
  id: 7,
  slug: 'btc-above-120k',
  title: 'Will BTC be above $120k on March 1?',
  status: 'FUNDED',
  expired: false,
  expirationTimestamp: Date.parse('2027-03-01T00:00:00Z'),
  marketType: 'single',
  tradeType: 'clob',
  prices: [0.6, 0.4],
  tokens: { yes: 'lm-yes', no: 'lm-no' },
  volumeFormatted: '900',
};
/** The Fed's March decision on Limitless too: its "Cut" market, a cent cheaper than Polymarket's. */
const fedCut: LimitlessMarket = {
  ...btc,
  id: 8,
  slug: 'fed-cut-lm',
  title: 'Cut',
  marketType: 'group',
  groupSlug: 'fed-march-lm',
  expirationTimestamp: Date.parse('2027-03-20T00:00:00Z'),
  prices: [0.59, 0.41],
  tokens: { yes: 'lm-cut-yes', no: 'lm-cut-no' },
};
const fedGroup: LimitlessMarket = {
  ...fedCut,
  id: 9,
  slug: 'fed-march-lm',
  title: 'Fed decision in March?',
  tradeType: 'group',
  groupSlug: null,
  markets: [fedCut],
};
class FakeLimitlessApi {
  async search(query: string) {
    return query.includes('fed') ? [fedGroup] : [btc];
  }
  async trending() {
    return [btc];
  }
  async market(slug: string) {
    const found = [btc, fedCut, fedGroup].find((m) => m.slug === slug);
    if (found) return found;
    throw new Error('no such market');
  }
  async book(slug: string) {
    return slug === fedCut.slug
      ? {
          bids: [{ price: 0.57, size: 500_000_000 }],
          asks: [{ price: 0.6, size: 500_000_000 }],
        }
      : {
          bids: [{ price: 0.58, size: 20_000_000 }],
          asks: [{ price: 0.61, size: 10_000_000 }],
        };
  }
  async history() {
    return [];
  }
}

describe('Polymarket read-only and paper (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  const settles: SettleCheck[] = [];
  const realFetch = globalThis.fetch;
  const http = () => request(app.getHttpServer());

  /** The user's own Privy app: enough to connect the wallet. */
  function fakePrivy() {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        if (url.hostname !== 'api.privy.io') return realFetch(input, init);
        const method = init?.method ?? 'GET';
        const body =
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        if (url.pathname === '/v1/policies' && method === 'GET')
          return Response.json({ data: [], next_cursor: null });
        if (url.pathname === '/v1/policies' && method === 'POST')
          return Response.json({ ...body, id: 'policy-1' });
        if (url.pathname === '/v1/wallets' && method === 'GET')
          return Response.json({ data: [], next_cursor: null });
        if (url.pathname === '/v1/wallets' && method === 'POST') {
          const chain = body!.chain_type as string;
          return Response.json({
            id: chain === 'ethereum' ? 'wallet-1' : `${chain}-1`,
            address: chain === 'ethereum' ? ADDRESS : `${chain}-address`,
            chain_type: chain,
          });
        }
        if (url.pathname === '/v1/wallets/wallet-1' && method === 'PATCH')
          return Response.json({ id: 'wallet-1', address: ADDRESS, ...body });
        if (url.pathname.endsWith('/balance'))
          return Response.json({ balances: [] });
        return Response.json({ error: 'Not found' }, { status: 404 });
      });
  }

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
    const agentId = agents.body[0].id as string;
    await prisma.agent.update({
      where: { id: agentId },
      data: { tools: ['wallet', 'polymarket'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await http()
      .put('/integrations/wallet/keys')
      .auth(token, { type: 'bearer' })
      .send({ appId: APP_ID, appSecret: APP_SECRET })
      .expect(200);
    await http()
      .put(`/integrations/polymarket/grants/${agentId}`)
      .auth(token, { type: 'bearer' })
      .send({ permissions: ['paper'] })
      .expect(200);
    return { token, orgId, agentId, userId: user.id };
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      send: async (id: string, text: string) => {
        for (let i = 0; i < 200; i++) {
          const res = await http()
            .get(`${base}/${id}`)
            .auth(token, { type: 'bearer' });
          if (res.status === 404 || !res.body.running) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        return http()
          .post(`${base}/${id}/messages`)
          .auth(token, { type: 'bearer' })
          .send({ text, timeZone: 'Europe/Berlin' })
          .expect(202);
      },
      settled: async (id: string, n: number) => {
        for (let i = 0; i < 200; i++) {
          const { body } = await http()
            .get(`${base}/${id}`)
            .auth(token, { type: 'bearer' })
            .expect(200);
          const messages = body.messages as Message[];
          if (
            messages.length >= n &&
            messages.every((m) => m.metadata.status !== 'streaming')
          )
            return messages;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('The thread never settled');
      },
    };
  }

  const output = (m: Message, tool: string) =>
    m.parts.findLast((p) => p.type === `tool-${tool}`)?.output;

  beforeAll(async () => {
    const steps: ReplySteps = {
      run: (_id, fn) => fn(),
      waitForDecision: () => new Promise((r) => setTimeout(r, 25)),
      maxWaits: 400,
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(AgentModels)
      .useValue({
        forAgent: async () => ({
          model,
          provider: 'ANTHROPIC',
          modelId: 'fake-model',
        }),
        fallbacksFor: async () => [],
      })
      .overrideProvider(ChatQueue)
      .useFactory({
        factory: (runner: ReplyRunner) => ({
          enqueue: async (req: ReplyRequest) => {
            runs.push(runner.run(req, steps));
          },
          decided: async () => undefined,
        }),
        inject: [ReplyRunner],
      })
      .overrideProvider(PolymarketApi)
      .useValue(api)
      .overrideProvider(LimitlessApi)
      .useValue(new FakeLimitlessApi())
      .overrideProvider(PredictionSettleQueue)
      .useValue({ plan: async (c: SettleCheck) => void settles.push(c) })
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async () => undefined,
        publishRun: async () => undefined,
        replyStarted: () => undefined,
        token: async () => ({}),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    market = fed();
    // Yes: 10 shares at 0.61, then plenty at 0.62; buyers at 0.59 and 0.58.
    books['yes-101'] = {
      asks: [
        { price: '0.62', size: '1000' },
        { price: '0.61', size: '10' },
      ],
      bids: [
        { price: '0.58', size: '1000' },
        { price: '0.59', size: '20' },
      ],
    };
    settles.length = 0;
    fakePrivy();
  });

  afterEach(async () => {
    await Promise.allSettled(runs.splice(0));
    answers = [];
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('finds markets and their odds, likeliest first, and a market with its history', async () => {
    const me = await account('pm-read');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          { id: 's-1', name: 'prediction_search', input: { query: 'fed' } },
          {
            id: 'm-1',
            name: 'prediction_market',
            input: { marketId: '101' },
          },
        ],
      },
      'The market gives a March cut 60%.',
    ];
    await c.send(id, '/odds fed');
    const [, reply] = await c.settled(id, 2);
    // A shortcut uses its own app's tools alone.
    const offered = model.lastCall?.tools ?? [];
    expect(offered).toContain('prediction_search');
    expect(
      offered.filter(
        (t) => !t.startsWith('prediction_') && !t.startsWith('request_'),
      ),
    ).toEqual([]);
    // A trading shortcut next, in the same chat: no prediction tools.
    answers = ['No Hyperliquid here yet.'];
    await c.send(id, '/ideas SOL');
    await c.settled(id, 4);
    expect(
      (model.lastCall?.tools ?? []).filter((t) => t.startsWith('prediction_')),
    ).toEqual([]);
    expect(output(reply, 'prediction_search')).toMatchObject({
      venue: 'polymarket',
      query: 'fed',
      events: [
        {
          title: 'Fed decision in March?',
          url: 'https://polymarket.com/event/fed-march',
          markets: [
            {
              id: '101',
              label: 'Cut',
              outcomes: [
                { name: 'Yes', price: 0.6 },
                { name: 'No', price: 0.4 },
              ],
            },
            { id: '102', label: 'Hold' },
          ],
        },
      ],
    });
    expect(output(reply, 'prediction_market')).toMatchObject({
      url: 'https://polymarket.com/market/fed-cut-march',
      outcome: 'Yes',
      range: '1w',
      history: [{ price: 0.5 }, { price: 0.6 }],
      bestBid: 0.59,
      bestAsk: 0.61,
    });
  });

  it("lists a category's busiest markets, and bets on paper from the card for the agent whose card it is", async () => {
    const me = await account('pm-card');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 's-2',
            name: 'prediction_search',
            input: { category: 'sports', limit: 10 },
          },
        ],
      },
      'Here are the busiest sports markets.',
    ];
    await c.send(id, '/odds sports');
    const [, reply] = await c.settled(id, 2);

    expect(output(reply, 'prediction_search')).toMatchObject({
      category: 'sports',
      query: null,
    });
    expect(api.trendingAsked.at(-1)).toEqual({ limit: 15, tag: 'sports' });

    const bet = (body: Record<string, unknown>) =>
      http()
        .post('/integrations/predictions/bets')
        .auth(me.token, { type: 'bearer' })
        .send({
          messageId: reply.id,
          toolCallId: 's-2',
          marketId: '101',
          outcome: 'Yes',
          amountUsd: 5,
          paper: true,
          ...body,
        });
    const { body: placed } = await bet({}).expect(200);
    expect(placed).toMatchObject({
      venue: 'polymarket',
      paper: true,
      addedTo: false,
      fill: { usd: 5 },
      position: { outcome: 'Yes', agentId: me.agentId, costUsd: 5 },
    });
    // Only what the card showed: another market, an outcome it hasn't, another card.
    await bet({ marketId: '999' }).expect(404);
    await bet({ outcome: 'Maybe' }).expect(400);
    await bet({ toolCallId: 'nope' }).expect(404);
    const { body: positions } = await http()
      .get('/integrations/predictions/positions')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(positions.open).toHaveLength(1);

    // Decided as a split: each share paid 50¢, not left open.
    market = fed({
      closed: true,
      outcomePrices: '["0.5", "0.5"]',
      resolutionStatus: 'resolved',
    });
    expect(await app.get(Predictions).settle(me.userId)).toBeNull();
    const { body: after } = await http()
      .get('/integrations/predictions/positions')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    const split = after.closed[0];
    expect(split).toMatchObject({ status: 'resolved', exitPrice: 0.5 });
    expect(split.proceedsUsd).toBeCloseTo(split.shares * 0.5, 1);
    const notices = (await c.settled(id, 3))
      .flatMap((m) => m.parts)
      .filter((p) => p.text?.startsWith('📝 Paper:'));
    expect(notices).toHaveLength(1);
    expect(notices[0].text).toContain(
      'was decided as a split (Yes 50¢, No 50¢ a share). Your Yes bet was paid 50¢ a share',
    );
    market = fed();
  });

  it('fills a paper bet through the real book, adds to it, and settles it once when decided', async () => {
    const me = await account('pm-paper');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'b-1',
            name: 'prediction_paper_buy',
            input: { marketId: '101', outcome: 'yes', amountUsd: 20 },
          },
        ],
      },
      'Bought on paper.',
    ];
    await c.send(id, 'Put $20 of paper on a March cut');
    const [, reply] = await c.settled(id, 2);
    // $6.10 buys 10 at 0.61, the other $13.90 buys 22.4194 at 0.62.
    const bought = output(reply, 'prediction_paper_buy')!;
    expect(bought).toMatchObject({
      paper: true,
      addedTo: false,
      fill: { usd: 20, shares: 32.4194, partial: false },
      position: {
        outcome: 'Yes',
        costUsd: 20,
        status: 'open',
        price: 0.6,
      },
    });
    expect(settles).toHaveLength(1);

    // A second bet on the same outcome adds to it.
    const svc = app.get(Predictions);
    const reply2 = {
      organisationId: me.orgId,
      userId: me.userId,
      agentId: me.agentId,
    };
    const again = await svc.paperBuy(reply2, {
      venue: 'polymarket',
      marketId: '101',
      outcome: 'Yes',
      amountUsd: 10,
    });
    expect(again.addedTo).toBe(true);
    expect(again.position.costUsd).toBe(30);

    // Nothing decided yet: still open, checked again later.
    expect(await svc.settle(me.userId)).toEqual(expect.any(Number));

    // Decided Yes: paid $1 a share, announced in the chat once.
    market = fed({ closed: true, outcomePrices: '["1", "0"]' });
    expect(await svc.settle(me.userId)).toBeNull();
    expect(await svc.settle(me.userId)).toBeNull();
    const { body } = await http()
      .get('/integrations/predictions/positions')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body.open).toEqual([]);
    expect(body.closed).toHaveLength(1);
    const shares = body.closed[0].shares as number;
    expect(body.closed[0]).toMatchObject({
      status: 'resolved',
      exitPrice: 1,
      proceedsUsd: Number(shares.toFixed(2)),
      pnlUsd: Number((shares - 30).toFixed(2)),
    });
    const thread = await c.settled(id, 3);
    const notices = thread
      .flatMap((m) => m.parts)
      .filter((p) => p.text?.startsWith('📝 Paper:'));
    expect(notices).toHaveLength(1);
    expect(notices[0].text).toContain('Your Yes bet won');
  });

  it('sells a paper position from the app at the bids, and refuses an empty book', async () => {
    const me = await account('pm-sell');
    const svc = app.get(Predictions);
    const reply = {
      organisationId: me.orgId,
      userId: me.userId,
      agentId: me.agentId,
    };
    await expect(
      svc.paperBuy(reply, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'No',
        amountUsd: 5,
      }),
    ).rejects.toThrow(/order book is empty/);
    await expect(
      svc.paperBuy(reply, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 0.5,
      }),
    ).rejects.toThrow(/paper bet is/);

    const { position } = await svc.paperBuy(reply, {
      venue: 'polymarket',
      marketId: '101',
      outcome: 'Yes',
      amountUsd: 6.1,
    });
    expect(position.shares).toBe(10);
    const { body } = await http()
      .post(`/integrations/predictions/positions/${position.id}/sell`)
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    // 10 shares at the best bid, 0.59.
    expect(body.position).toMatchObject({
      status: 'sold',
      exitPrice: 0.59,
      proceedsUsd: 5.9,
      pnlUsd: -0.2,
    });
    await http()
      .post(`/integrations/predictions/positions/${position.id}/sell`)
      .auth(me.token, { type: 'bearer' })
      .expect(400);
    // Someone else's position isn't found.
    const other = await account('pm-other');
    await http()
      .post(`/integrations/predictions/positions/${position.id}/sell`)
      .auth(other.token, { type: 'bearer' })
      .expect(404);
  });
  // Limitless is off for now (LIMITLESS_ON).
  it.skipIf(!LIMITLESS_ON)(
    'searches every venue the agent may use, and bets on paper only on those',
    async () => {
      const me = await account('pm-venues');
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      const buy = {
        venue: 'limitless',
        marketId: 'btc-above-120k',
        outcome: 'No',
        amountUsd: 4.2,
      };
      // Polymarket only, so far: no Limitless bet, the user is asked for it.
      answers = [
        {
          toolCalls: [{ id: 'v-1', name: 'prediction_paper_buy', input: buy }],
        },
        'Not on Limitless.',
      ];
      await c.send(id, 'Put $4.20 of paper on BTC staying under on Limitless');
      const [, refused] = await c.settled(id, 2);
      const asked = output(refused, 'prediction_paper_buy')!;
      expect(asked).toMatchObject({
        status: 'pending',
        input: { integration: 'limitless', permissions: ['read', 'paper'] },
      });
      // Not now: the agent is told, and says so.
      answers = ['Okay, not on Limitless.'];
      await http()
        .post(
          `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${asked.approvalId as string}`,
        )
        .auth(me.token, { type: 'bearer' })
        .send({ approved: false })
        .expect(201);
      await c.settled(id, 3);

      await prisma.agent.update({
        where: { id: me.agentId },
        data: { tools: ['wallet', 'polymarket', 'limitless'] },
      });
      await http()
        .put(`/integrations/limitless/grants/${me.agentId}`)
        .auth(me.token, { type: 'bearer' })
        .send({ permissions: ['paper'] })
        .expect(200);
      answers = [
        {
          toolCalls: [
            { id: 'v-2', name: 'prediction_search', input: { query: 'btc' } },
            { id: 'v-3', name: 'prediction_paper_buy', input: buy },
          ],
        },
        'Found and bought.',
      ];
      await c.send(id, 'Find BTC markets and bet it');
      const [, , , , found] = await c.settled(id, 5);
      const events = output(found, 'prediction_search')!.events as {
        venue: string;
        url: string;
      }[];
      expect(events.map((e) => e.venue).sort()).toEqual([
        'limitless',
        'polymarket',
      ]);
      expect(events.find((e) => e.venue === 'limitless')!.url).toBe(
        'https://limitless.exchange/markets/btc-above-120k',
      );
      // No at 1 − the best Yes bid (0.58): $4.20 buys 10 shares at 0.42.
      expect(output(found, 'prediction_paper_buy')).toMatchObject({
        venue: 'limitless',
        venueName: 'Limitless',
        fill: { usd: 4.2, shares: 10 },
        position: { outcome: 'No', costUsd: 4.2 },
      });
      const { body } = await http()
        .get('/integrations/predictions/positions')
        .auth(me.token, { type: 'bearer' })
        .expect(200);
      expect(body.open).toEqual([
        expect.objectContaining({ venue: 'limitless', venueName: 'Limitless' }),
      ]);
    },
  );
  it.skipIf(!LIMITLESS_ON)(
    'compares the same market across venues and bets from the card where it buys the most',
    async () => {
      const me = await account('pm-compare');
      await prisma.agent.update({
        where: { id: me.agentId },
        data: { tools: ['wallet', 'polymarket', 'limitless'] },
      });
      await http()
        .put(`/integrations/limitless/grants/${me.agentId}`)
        .auth(me.token, { type: 'bearer' })
        .send({ permissions: ['paper'] })
        .expect(200);
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [
        {
          toolCalls: [
            { id: 'c-1', name: 'prediction_compare', input: { query: 'fed' } },
          ],
        },
        'Limitless is a cent cheaper on a cut.',
      ];
      await c.send(id, '/compare fed');
      const [, reply] = await c.settled(id, 2);
      const compared = output(reply, 'prediction_compare') as {
        comparisons: {
          events: { venue: string }[];
          lines: {
            label: string;
            sides: {
              name: string;
              best: string;
              gap: number;
              quotes: {
                venue: string;
                marketId: string;
                outcome: string;
                ask: number;
              }[];
            }[];
          }[];
        }[];
      };
      expect(compared.comparisons).toHaveLength(1);
      const [cut] = compared.comparisons[0].lines;
      expect(cut.label).toBe('Cut');
      const yes = cut.sides[0];
      expect(yes).toMatchObject({ name: 'Yes', best: 'limitless', gap: 0.01 });
      expect(yes.quotes.map((q) => [q.venue, q.marketId, q.ask])).toEqual([
        ['polymarket', '101', 0.61],
        ['limitless', 'fed-cut-lm', 0.6],
      ]);
      const legs = yes.quotes.map(({ venue, marketId, outcome }) => ({
        venue,
        marketId,
        outcome,
      }));

      // $20: 10 at 0.61 then 0.62 on Polymarket (32.42 shares); all at 0.60 on Limitless (33.33).
      const { body: quotes } = await http()
        .post('/integrations/predictions/quotes')
        .auth(me.token, { type: 'bearer' })
        .send({ legs, amountUsd: 20 })
        .expect(200);
      expect(quotes).toMatchObject({
        best: 'limitless',
        quotes: [
          { venue: 'limitless', shares: 33.3333 },
          { venue: 'polymarket', shares: 32.4194 },
        ],
      });

      const best = (body: Record<string, unknown>) =>
        http()
          .post('/integrations/predictions/bets/best')
          .auth(me.token, { type: 'bearer' })
          .send({
            messageId: reply.id,
            toolCallId: 'c-1',
            legs,
            amountUsd: 20,
            paper: true,
            ...body,
          });
      const { body: placed } = await best({}).expect(200);
      expect(placed).toMatchObject({
        paper: true,
        venue: 'limitless',
        position: {
          venue: 'limitless',
          marketId: 'fed-cut-lm',
          outcome: 'Yes',
        },
      });
      expect(placed.route).toHaveLength(2);
      // Only what the card lined up: another outcome isn't on it.
      await best({
        legs: legs.map((l) => ({ ...l, outcome: 'Maybe' })),
      }).expect(404);
      // Live: only venues that take live bets; Limitless alone doesn't yet.
      const { body: refused } = await best({
        legs: legs.filter((l) => l.venue === 'limitless'),
        paper: false,
      }).expect(400);
      expect(refused.message).toMatch(
        /Live bets on Limitless aren't available yet/,
      );
    },
  );
});
