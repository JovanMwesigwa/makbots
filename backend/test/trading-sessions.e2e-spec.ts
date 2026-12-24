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
import { HyperliquidApi } from '../src/integrations/hyperliquid/hyperliquid.api.js';
import { Hyperliquid } from '../src/integrations/hyperliquid/hyperliquid.service.js';
import {
  PerpsWatchQueue,
  type PerpsWatchCheck,
} from '../src/integrations/hyperliquid/perps-watch.js';
import { EvmChains } from '../src/integrations/wallet/evm-chains.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  SessionQueue,
  type SessionTick,
} from '../src/trading-sessions/session-queue.js';
import { MarketTape } from '../src/trading-sessions/market-tape.js';
import { TradingSessionsService } from '../src/trading-sessions/trading-sessions.service.js';

const APP_ID = 'user-privy-app-sessions';
const APP_SECRET = 'privy_app_secret_users_own_sessions_1234';
const ADDRESS = '0x2222222222222222222222222222222222222222';

/** Hyperliquid, faked at the SDK's transport: BTC and ETH on the main exchange. */
const PRICES: Record<string, string> = { BTC: '100000', ETH: '4000' };
/** Yesterday's prices, where a test moves one: the price now otherwise. */
const PREV_DAY: Record<string, string> = {};
const UNIVERSE = [
  { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
  { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
];
type Position = { coin: string; szi: string; entryPx: string };
let positions: Position[] = [];
let fills: Record<string, unknown>[] = [];
/** The main exchange's free USDC (a test empties it to see a live session wait for funding). */
let withdrawable = '5000';
const exchanged: Record<string, unknown>[] = [];

const transport = {
  isTestnet: false,
  request: async (endpoint: string, payload: Record<string, unknown>) => {
    if (endpoint === 'info') return info(payload);
    const action = payload.action as Record<string, unknown>;
    exchanged.push(action);
    if (action.type !== 'order')
      return { status: 'ok', response: { type: 'default' } };
    const orders = action.orders as {
      a: number;
      b: boolean;
      s: string;
      t: { limit?: { tif: string } };
    }[];
    return {
      status: 'ok',
      response: {
        type: 'order',
        data: {
          statuses: orders.map((o, i) => {
            if (!o.t.limit) return 'waitingForTrigger';
            const coin = UNIVERSE[o.a].name;
            const signed = Number(o.s) * (o.b ? 1 : -1);
            const held = positions.find((p) => p.coin === coin);
            if (held) {
              held.szi = String(Number(held.szi) + signed);
              if (Math.abs(Number(held.szi)) < 1e-9)
                positions = positions.filter((p) => p !== held);
            } else
              positions.push({
                coin,
                szi: String(signed),
                entryPx: PRICES[coin],
              });
            return {
              filled: { totalSz: o.s, avgPx: PRICES[coin], oid: 7 + i },
            };
          }),
        },
      },
    };
  },
};

function info(payload: Record<string, unknown>) {
  const dex = (payload.dex as string | undefined) ?? '';
  const universe = dex ? [] : UNIVERSE;
  switch (payload.type) {
    case 'perpDexs':
      return [null];
    case 'metaAndAssetCtxs':
      return [
        { universe, marginTables: [] },
        universe.map((m) => ({
          markPx: PRICES[m.name],
          midPx: PRICES[m.name],
          prevDayPx: PREV_DAY[m.name] ?? PRICES[m.name],
          funding: '0.0000125',
          openInterest: '100',
          dayNtlVlm: '1000000000',
          oraclePx: PRICES[m.name],
          premium: '0',
          impactPxs: null,
          dayBaseVlm: '10',
        })),
      ];
    case 'perpConciseAnnotations':
      return [];
    case 'allMids':
      return Object.fromEntries(universe.map((m) => [m.name, PRICES[m.name]]));
    case 'candleSnapshot': {
      // Hourly candles rising to the price now.
      const req = payload.req as { coin: string; startTime: number };
      const now = Number(PRICES[req.coin]);
      return Array.from({ length: 100 }, (_, i) => {
        const c = now - (99 - i) * (now / 2000);
        return {
          t: req.startTime + i * 3_600_000,
          T: req.startTime + (i + 1) * 3_600_000 - 1,
          s: req.coin,
          i: '1h',
          o: String(c - now / 4000),
          c: String(c),
          h: String(c + now / 1000),
          l: String(c - now / 1000),
          v: '12.5',
          n: 100,
        };
      });
    }
    case 'clearinghouseState':
      return {
        marginSummary: {
          accountValue: dex ? '0' : '5000',
          totalNtlPos: '0',
          totalRawUsd: '0',
          totalMarginUsed: '0',
        },
        crossMarginSummary: {
          accountValue: '0',
          totalNtlPos: '0',
          totalRawUsd: '0',
          totalMarginUsed: '0',
        },
        crossMaintenanceMarginUsed: '0',
        withdrawable: dex ? '0' : withdrawable,
        assetPositions: (dex ? [] : positions).map((p) => {
          const value = Math.abs(Number(p.szi)) * Number(PRICES[p.coin]);
          return {
            type: 'oneWay',
            position: {
              coin: p.coin,
              szi: p.szi,
              leverage: { type: 'cross', value: 5 },
              entryPx: p.entryPx,
              positionValue: String(value),
              unrealizedPnl: '0',
              returnOnEquity: '0',
              liquidationPx: String(Number(PRICES[p.coin]) * 0.8),
              marginUsed: String(value / 5),
              maxLeverage: 40,
              cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
            },
          };
        }),
        time: Date.now(),
      };
    case 'frontendOpenOrders':
      return [];
    case 'userFillsByTime':
      return fills;
    case 'userFunding':
      return [];
    case 'orderStatus':
      return { status: 'unknownOid' };
    default:
      throw new Error(`The fake Hyperliquid has no ${String(payload.type)}`);
  }
}

class FakeHyperliquidApi extends HyperliquidApi {
  override readonly transport = transport as never;
}

// Trading sessions: the group chat's agents trading Hyperliquid perps on
// their own from a budget, in roles, on paper (filled at real prices) or
// live, held to the session's limits by code, until it ends. Hyperliquid
// is faked at its transport, Privy at fetch; replies run in-process.
describe('Trading sessions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: TradingSessionsService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'Nothing to add.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  const ticks: SessionTick[] = [];
  const realFetch = globalThis.fetch;
  const http = () => request(app.getHttpServer());
  const auth = { type: 'bearer' } as const;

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
          return Response.json(
            chain === 'ethereum'
              ? { id: 'wallet-1', address: ADDRESS, chain_type: chain }
              : {
                  id: `${chain}-1`,
                  address: `${chain}-address`,
                  chain_type: chain,
                },
          );
        }
        if (url.pathname === '/v1/wallets/wallet-1' && method === 'PATCH')
          return Response.json({ id: 'wallet-1', address: ADDRESS, ...body });
        if (url.pathname.endsWith('/balance'))
          return Response.json({ balances: [] });
        if (url.pathname === '/v1/wallets/wallet-1/rpc')
          return Response.json({
            method: 'eth_signTypedData_v4',
            data: { encoding: 'hex', signature: `0x${'11'.repeat(64)}1b` },
          });
        return Response.json({ error: 'Not found' }, { status: 404 });
      });
  }

  /** A new user, their group chat, and its agents by name. */
  async function account(label: string, live = false) {
    const email = `${label}-${randomUUID()}@test.local`;
    emails.push(email);
    const { body } = await http()
      .post('/auth/register')
      .send({ email, password: 'password123' })
      .expect(201);
    const token = body.accessToken as string;
    const orgs = await http().get('/organisations').auth(token, auth);
    const orgId = orgs.body[0].id as string;
    const {
      body: [group],
    } = await http()
      .get(`/organisations/${orgId}/team-chats`)
      .auth(token, auth)
      .expect(200);
    const agents = await http()
      .get(`/organisations/${orgId}/agents`)
      .auth(token, auth);
    const byName = Object.fromEntries(
      (agents.body as { id: string; name: string }[]).map((a) => [
        a.name,
        a.id,
      ]),
    );
    if (live)
      await http()
        .put('/integrations/wallet/keys')
        .auth(token, auth)
        .send({ appId: APP_ID, appSecret: APP_SECRET })
        .expect(200);
    const base = `/organisations/${orgId}/trading-sessions`;
    return {
      token,
      orgId,
      byName,
      teamChatId: group.id as string,
      conversationId: group.conversationId as string,
      leadId: group.leadId as string,
      start: (body: object, status = 201) =>
        http()
          .post(base)
          .auth(token, auth)
          .send({ teamChatId: group.id, ...body })
          .expect(status),
      current: () =>
        http()
          .get(`${base}/current`)
          .query({ teamChatId: group.id })
          .auth(token, auth)
          .expect(200),
      stop: (id: string) =>
        http().post(`${base}/${id}/stop`).auth(token, auth).expect(200),
      history: () =>
        http()
          .get(base)
          .query({ teamChatId: group.id })
          .auth(token, auth)
          .expect(200),
      one: (id: string, status = 200) =>
        http().get(`${base}/${id}`).auth(token, auth).expect(status),
      update: (id: string, body: object, status = 200) =>
        http()
          .patch(`${base}/${id}`)
          .auth(token, auth)
          .send(body)
          .expect(status),
    };
  }

  /** koko finds trades, boki reviews them, tiko trades (told, in its own words, to follow the trend). */
  const setup = (
    me: { byName: Record<string, string> },
    overrides: object = {},
  ) => ({
    mode: 'paper',
    budgetUsd: 1000,
    minutes: 120,
    rules: {
      markets: ['btc', 'eth'],
      maxLeverage: 5,
      stopLossPercent: 10,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 30,
    },
    roles: {
      [me.byName.koko]: 'analyst',
      [me.byName.boki]: 'risk',
      [me.byName.tiko]: 'trader',
    },
    briefs: { [me.byName.tiko]: 'Only trade with the trend; say why.' },
    timeZone: 'Europe/Berlin',
    ...overrides,
  });

  async function settled() {
    while (runs.length) await Promise.allSettled(runs.splice(0));
  }

  const messages = (conversationId: string) =>
    prisma.message.findMany({
      where: { conversationId },
      orderBy: { seq: 'asc' },
    });

  const textOf = (m: { parts: unknown }) =>
    (m.parts as { type: string; text?: string }[])
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('');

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
      .overrideProvider(HyperliquidApi)
      .useValue(new FakeHyperliquidApi())
      .overrideProvider(PerpsWatchQueue)
      .useValue({ plan: async (_c: PerpsWatchCheck) => undefined })
      .overrideProvider(SessionQueue)
      .useValue({ plan: async (t: SessionTick) => void ticks.push(t) })
      .overrideProvider(EvmChains)
      .useValue({
        balances: async (
          _n: unknown,
          _w: string,
          tokens: { address: string }[],
        ) => ({
          native: 0n,
          tokens: Object.fromEntries(
            tokens.map((t) => [t.address.toLowerCase(), 0n]),
          ),
        }),
        tokenInfo: async () => {
          throw new Error('No token there.');
        },
        simulate: async () => ({ ok: true, changes: {} }),
        confirmed: async () => true,
        allowance: async () => 0n,
      })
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
    sessions = app.get(TradingSessionsService);
  });

  beforeEach(() => {
    positions = [];
    fills = [];
    exchanged.length = 0;
    ticks.length = 0;
    PRICES.BTC = '100000';
    PRICES.ETH = '4000';
    app.get(Hyperliquid).forgetMarkets('');
    fakePrivy();
  });

  afterEach(async () => {
    await settled();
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

  /** Every tool part in the thread (the session's), in order. */
  const toolParts = async (conversationId: string, name: string) =>
    (await messages(conversationId)).flatMap((m) =>
      (m.parts as { type: string; output?: Record<string, unknown> }[]).filter(
        (p) => p.type === `tool-${name}`,
      ),
    );

  /** The session's own messages (check-ins, wake-ups), as text. */
  const wakes = async (conversationId: string) =>
    (await messages(conversationId))
      .filter((m) => (m.metadata as { via?: string } | null)?.via === 'session')
      .map(textOf);

  /** Moves BTC and ETH, and forgets the cached markets. */
  const move = (prices: Record<string, string>) => {
    Object.assign(PRICES, prices);
    app.get(Hyperliquid).forgetMarkets('');
  };

  it('hands work on in roles: a setup, a proposal, its review, then a stop talked over, and the end', async () => {
    const me = await account('paper');
    // The first check-in asks koko, boki, then tiko; tiko's proposal tags
    // boki back, and boki's review tags tiko with the outcome.
    answers = [
      { toolCalls: [{ id: 'scan', name: 'session_scan', input: {} }] },
      'BTC is trending up on the hourly: long above 100k, stop 99k. @tiko',
      'Nothing open yet: fine by me.',
      {
        toolCalls: [
          {
            id: 'too-big',
            name: 'session_propose_trade',
            input: {
              market: 'btc',
              side: 'long',
              marginUsd: 600,
              leverage: 5,
              reason: 'Trend.',
            },
          },
          {
            id: 'propose',
            name: 'session_propose_trade',
            input: {
              market: 'btc',
              side: 'long',
              marginUsd: 200,
              leverage: 5,
              reason: 'Hourly uptrend.',
            },
          },
        ],
      },
      'Proposed a BTC long, $200 at 5x. @boki, can you review?',
      {
        toolCalls: [
          {
            id: 'bigger',
            name: 'session_review_trade',
            input: { approve: true, note: 'More.', marginUsd: 300 },
          },
          {
            id: 'review',
            name: 'session_review_trade',
            input: {
              approve: true,
              note: 'Fine, with a tighter stop.',
              stopLoss: 99_000,
            },
          },
        ],
      },
      '@tiko approved and open, stop moved up to 99k.',
      'Thanks.',
    ];
    const started = await me.start(setup(me));
    const id = started.body.id as string;
    expect(started.body).toMatchObject({
      mode: 'paper',
      status: 'running',
      budgetUsd: 1000,
      rules: expect.objectContaining({ markets: ['BTC', 'ETH'] }),
      // makbots picks how long it may go quiet: a tenth-ish of two hours.
      roundMinutes: 10,
    });
    expect(started.body.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'tiko',
          role: 'trader',
          brief: 'Only trade with the trend; say why.',
        }),
        expect.objectContaining({
          name: 'boki',
          role: 'risk',
          brief: expect.stringMatching(/^Protect the budget/),
        }),
      ]),
    );
    await settled();

    const [first] = await wakes(me.conversationId);
    expect(first).toMatch(
      /^\*\*Session on\*\*.*\n@koko \(Analyst\).*\n@boki \(Risk manager\).*\n@tiko \(Trader\)/s,
    );
    const proposals = await toolParts(
      me.conversationId,
      'session_propose_trade',
    );
    expect(proposals[0].output).toEqual({
      error: expect.stringContaining(
        'at most 50% of the budget: $500 of margin',
      ),
    });
    expect(proposals[1].output).toMatchObject({
      status: 'waiting for review',
      next: expect.stringContaining('@boki'),
    });
    const reviews = await toolParts(me.conversationId, 'session_review_trade');
    expect(reviews[0].output).toEqual({
      error: expect.stringContaining('You can only make it smaller'),
    });
    expect(reviews[1].output).toMatchObject({
      approved: true,
      opened: expect.stringContaining('long BTC'),
    });
    // The replies in order: koko, boki, tiko, boki again (tagged), tiko again.
    const by = (await messages(me.conversationId))
      .filter((m) => m.role === 'ASSISTANT')
      .map((m) => (m.metadata as { agentId?: string } | null)?.agentId);
    const ids = me.byName;
    expect(by.slice(-5)).toEqual([
      ids.koko === me.leadId ? undefined : ids.koko,
      ids.boki === me.leadId ? undefined : ids.boki,
      ids.tiko === me.leadId ? undefined : ids.tiko,
      ids.boki === me.leadId ? undefined : ids.boki,
      ids.tiko === me.leadId ? undefined : ids.tiko,
    ]);

    const [proposal] = await prisma.sessionProposal.findMany({
      where: { sessionId: id },
    });
    expect(proposal).toMatchObject({
      status: 'approved',
      reviewerId: ids.boki,
      reviewNote: 'Fine, with a tighter stop. (changed: stop $99,000)',
    });
    const [trade] = await prisma.sessionTrade.findMany({
      where: { sessionId: id },
    });
    expect(trade.id).toBe(proposal.tradeId);
    expect(trade.agentId).toBe(ids.tiko);
    expect(Number(trade.entryPrice)).toBeCloseTo(100_050, 0);
    expect(Number(trade.stopLoss)).toBe(99_000);
    expect(exchanged).toHaveLength(0);

    // BTC falls through the stop: closed by the next check, and the trader
    // and risk manager woken to talk it over.
    answers = ['Stopped: the breakout failed.', 'Agreed, smaller next time.'];
    move({ BTC: '98500' });
    expect(await sessions.tick(id)).not.toBeNull();
    await settled();
    const stopped = await prisma.sessionTrade.findUniqueOrThrow({
      where: { id: trade.id },
    });
    expect(stopped).toMatchObject({ status: 'closed', closedBy: 'stop_loss' });
    expect((await wakes(me.conversationId)).at(-1)).toMatch(
      /^\*\*Stop hit\*\* · long BTC closed at .*, -\$.*\. @boki @tiko: what went wrong/,
    );
    const now = (await me.current()).body;
    expect(now.book).toMatchObject({ closed: 1, losses: 1, open: 0 });
    expect(now.proposals).toEqual([
      expect.objectContaining({
        status: 'approved',
        by: 'tiko',
        reviewer: 'boki',
      }),
    ]);
    expect(now.rounds).toBe(2);

    // Its time is up: the result posted.
    await prisma.tradingSession.update({
      where: { id },
      data: { endsAt: new Date() },
    });
    expect(await sessions.tick(id)).toBeNull();
    const ended = (await me.current()).body;
    expect(ended).toMatchObject({ status: 'ended', endReason: 'time' });
    expect(textOf((await messages(me.conversationId)).at(-1)!)).toMatch(
      /^\*\*Session ended\.\*\* Time is up\. \$1,000\.00 → /,
    );

    // Its receipt, for the slip its owner downloads: the figures and the crew, nothing about the user.
    const { body: receipt } = await http()
      .get(`/organisations/${me.orgId}/trading-sessions/${id}/receipt`)
      .auth(me.token, auth)
      .expect(200);
    expect(receipt).toMatchObject({
      mode: 'paper',
      venue: 'Hyperliquid',
      endReason: 'time',
      budgetUsd: 1000,
      trades: 1,
      wins: 0,
      losses: 1,
      best: null,
      reviews: { approved: 1, rejected: 0 },
      items: [
        expect.objectContaining({
          market: 'BTC',
          side: 'long',
          leverage: 5,
          marginUsd: 200,
          by: 'tiko',
        }),
      ],
      byMarket: [{ market: 'BTC', trades: 1 }],
      crew: expect.arrayContaining([
        { name: 'tiko', role: 'trader', avatar: 'tiko' },
      ]),
    });
    expect(receipt.netUsd).toBeLessThan(0);
    expect(JSON.stringify(receipt)).not.toMatch(
      new RegExp(`${me.orgId}|@test\\.local|${id}`),
    );
    // Only its owner gets it.
    const other = await account('receipt-other');
    await http()
      .get(`/organisations/${other.orgId}/trading-sessions/${id}/receipt`)
      .auth(other.token, auth)
      .expect(404);
  });

  it('lets a winner run: no fixed target, its stop trails the price once it is up its risk, never back', async () => {
    const me = await account('trail');
    answers = [
      'BTC is breaking out: long, stop $99,000. @tiko',
      {
        toolCalls: [
          {
            id: 'open',
            name: 'session_open_position',
            input: {
              market: 'BTC',
              side: 'long',
              marginUsd: 100,
              leverage: 5,
              stopLoss: 99_000,
              reason: 'Breakout.',
            },
          },
        ],
      },
      'Long BTC.',
    ];
    const id = (
      await me.start(
        setup(me, {
          roles: {
            [me.byName.koko]: 'analyst',
            [me.byName.tiko]: 'trader',
          },
        }),
      )
    ).body.id as string;
    await settled();
    const [opened] = await toolParts(
      me.conversationId,
      'session_open_position',
    );
    expect(opened.output).toMatchObject({
      trailing: expect.stringContaining('the stop follows the price'),
    });
    const trade = async () =>
      (await prisma.sessionTrade.findMany({ where: { sessionId: id } }))[0];
    const first = await trade();
    const entry = Number(first.entryPrice);
    const gap = entry - 99_000;
    expect(first.takeProfit).toBeNull();
    expect(Number(first.trailGap)).toBeCloseTo(gap, 6);

    // Up, but not yet as much as it risks: the stop stays.
    move({ BTC: String(Math.round(entry + gap / 2)) });
    await sessions.tick(id);
    await settled();
    expect(Number((await trade()).stopLoss)).toBe(99_000);

    // Up its risk and more: the stop follows, past break-even, and the crew is told to let it run.
    move({ BTC: '102000' });
    await sessions.tick(id);
    await settled();
    expect(Number((await trade()).stopLoss)).toBeCloseTo(102_000 - gap, 6);
    expect(
      (await wakes(me.conversationId)).some((w) =>
        w.includes('its stop now trails the price'),
      ),
    ).toBe(true);

    // A dip that stays above the stop: it doesn't move back.
    move({ BTC: '101500' });
    await sessions.tick(id);
    await settled();
    expect(Number((await trade()).stopLoss)).toBeCloseTo(102_000 - gap, 6);

    // Nor can an agent loosen it.
    await expect(
      sessions.protect(
        await prisma.tradingSession.findUniqueOrThrow({ where: { id } }),
        'BTC',
        { stopLoss: 99_500 },
      ),
    ).rejects.toThrow(/only move tighter/);

    // The price turns through it: closed in profit, by the trailing stop.
    move({ BTC: String(Math.round(102_000 - gap - 100)) });
    await sessions.tick(id);
    await settled();
    const closed = await trade();
    expect(closed).toMatchObject({
      status: 'closed',
      closedBy: 'trailing_stop',
    });
    expect(Number(closed.pnlUsd)).toBeGreaterThan(0);
    expect(
      (await wakes(me.conversationId)).some((w) =>
        w.startsWith('**Trailing stop hit** · long BTC closed at'),
      ),
    ).toBe(true);
    await me.stop(id);
  });

  it("wakes whoever's job it is: a watch reached, a review left waiting, a quiet spell", async () => {
    const me = await account('wakes');
    answers = [
      {
        toolCalls: [
          {
            id: 'now',
            name: 'session_watch',
            input: {
              market: 'ETH',
              trigger: 'above',
              price: 3900,
              side: 'long',
              note: 'Already there.',
            },
          },
          {
            id: 'watch',
            name: 'session_watch',
            input: {
              market: 'ETH',
              trigger: 'above',
              price: 4100,
              side: 'long',
              note: 'Breakout: long above 4100, stop 4020, target 4300.',
            },
          },
        ],
      },
      'Watching ETH above 4100.',
      'Nothing to manage.',
      'Waiting for the breakout.',
    ];
    const id = (await me.start(setup(me))).body.id as string;
    await settled();
    const watches = await toolParts(me.conversationId, 'session_watch');
    expect(watches[0].output).toEqual({
      error: expect.stringContaining('would go off at once'),
    });
    expect(watches[1].output).toMatchObject({
      watching: expect.stringContaining('ETH above $4,100'),
    });

    // Nothing happened: no one is woken.
    const before = (await wakes(me.conversationId)).length;
    await sessions.tick(id);
    await settled();
    expect(await wakes(me.conversationId)).toHaveLength(before);

    // ETH breaks out: the trader is woken with koko's idea, and proposes
    // it, but doesn't tag the risk manager.
    answers = [
      {
        toolCalls: [
          {
            id: 'propose',
            name: 'session_propose_trade',
            input: {
              market: 'ETH',
              side: 'long',
              marginUsd: 100,
              leverage: 3,
              stopLoss: 4020,
              reason: "koko's breakout.",
            },
          },
        ],
      },
      'Proposed the ETH long.',
    ];
    move({ ETH: '4120' });
    await sessions.tick(id);
    await settled();
    expect((await wakes(me.conversationId)).at(-1)).toMatch(
      /^\*\*Watch hit\*\* · ETH is above \$4,100 \(now \$4,120\)\. Koko's idea, long: Breakout.*\n@tiko: does it still stand\? Propose it to risk/s,
    );
    const [proposal] = await prisma.sessionProposal.findMany({
      where: { sessionId: id },
    });
    expect(proposal.status).toBe('pending');

    // Left waiting: the risk manager is reminded, and rejects it.
    answers = [
      {
        toolCalls: [
          {
            id: 'reject',
            name: 'session_review_trade',
            input: { approve: false, note: 'Funding is too high to chase.' },
          },
        ],
      },
      '@tiko rejected: funding is too high to chase.',
      'Fair.',
    ];
    await prisma.sessionProposal.update({
      where: { id: proposal.id },
      data: { createdAt: new Date(Date.now() - 60_000) },
    });
    await sessions.tick(id);
    await settled();
    expect((await wakes(me.conversationId)).at(-1)).toMatch(
      /^\*\*Review waiting\*\* · Tiko wants to go long ETH 3x with \$100\.00: koko's breakout\.\n@boki: approve or reject it/,
    );
    expect(
      await prisma.sessionProposal.findUniqueOrThrow({
        where: { id: proposal.id },
      }),
    ).toMatchObject({
      status: 'rejected',
      reviewNote: 'Funding is too high to chase.',
    });
    expect(await prisma.sessionTrade.count({ where: { sessionId: id } })).toBe(
      0,
    );

    // Quiet for its spell: everyone checks in.
    answers = ['Nothing new.', 'All fine.', 'Waiting.'];
    await prisma.tradingSession.update({
      where: { id },
      data: { nextRoundAt: new Date() },
    });
    await sessions.tick(id);
    await settled();
    expect((await wakes(me.conversationId)).at(-1)).toMatch(
      /^\*\*Check-in\*\* · quiet for 10 minutes/,
    );

    // No scout in this crew: the session's own ETH on the move still wakes the analyst.
    app.get(MarketTape).remember({
      at: Date.now() - 16 * 60_000,
      prices: new Map([['ETH', 4000]]),
    });
    answers = ['ETH is running: a pullback to $4,100 would be the entry.'];
    await prisma.tradingSession.update({
      where: { id },
      data: {
        scoutedAt: new Date(Date.now() - 3 * 60_000),
        nextRoundAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    await sessions.tick(id);
    await settled();
    expect((await wakes(me.conversationId)).at(-1)).toBe(
      '**On the move** · ETH is up 3.0% in 15 minutes.\n@koko: a setup now (with the move, or against it), or move a watch closer?',
    );
  });

  it('lets a scout pick the markets when the user leaves them open, and keeps trades to them', async () => {
    const me = await account('scout');
    const open = (overrides: object = {}) =>
      setup(me, {
        rules: { ...setup(me).rules, markets: [] },
        roles: {
          [me.byName.mak]: 'scout',
          [me.byName.koko]: 'analyst',
          [me.byName.boki]: 'risk',
          [me.byName.tiko]: 'trader',
        },
        ...overrides,
      });
    // No markets and no scout: nothing to trade.
    await me.start(
      open({
        roles: {
          [me.byName.koko]: 'analyst',
          [me.byName.tiko]: 'trader',
        },
      }),
      400,
    );

    answers = [
      {
        toolCalls: [
          { id: 'scan', name: 'session_scout', input: {} },
          {
            id: 'add',
            name: 'session_add_market',
            input: { market: 'eth', why: 'Busiest mover today.' },
          },
          {
            id: 'again',
            name: 'session_add_market',
            input: { market: 'ETH', why: 'Again.' },
          },
        ],
      },
      'Added ETH: the busiest mover. @koko, have a look.',
      'ETH is trending up.',
      'Nothing to review yet.',
      {
        toolCalls: [
          {
            id: 'btc',
            name: 'session_propose_trade',
            input: {
              market: 'BTC',
              side: 'long',
              marginUsd: 100,
              leverage: 2,
              reason: 'Not ours.',
            },
          },
        ],
      },
      'Waiting on ETH.',
    ];
    const id = (await me.start(open())).body.id as string;
    await settled();

    const [first] = await wakes(me.conversationId);
    expect(first).toMatch(
      /^\*\*Session on\*\*.*\n@mak \(Scout\): pick the markets to start with.*\n@koko \(Analyst\)/s,
    );
    const [scan] = await toolParts(me.conversationId, 'session_scout');
    expect(scan.output).toMatchObject({
      inSession: [],
      room: 12,
      busiest: expect.arrayContaining([
        expect.objectContaining({ market: 'ETH', maxLeverage: 25 }),
      ]),
    });
    const adds = await toolParts(me.conversationId, 'session_add_market');
    expect(adds[0].output).toMatchObject({ added: 'ETH', markets: ['ETH'] });
    expect(adds[1].output).toEqual({
      error: expect.stringContaining('in the session already'),
    });
    // Trades stay in the scout's markets.
    expect(
      (await toolParts(me.conversationId, 'session_propose_trade'))[0].output,
    ).toEqual({
      error: expect.stringContaining("isn't one of this session's markets"),
    });
    const session = await prisma.tradingSession.findUniqueOrThrow({
      where: { id },
    });
    expect(session.rules).toMatchObject({ markets: ['ETH'] });
    expect((await me.current()).body.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'mak',
          role: 'scout',
          brief: expect.stringMatching(/^Find where to trade/),
        }),
      ]),
    );

    // The lookout: its first scan only notes what's notable already.
    const before = (await wakes(me.conversationId)).length;
    await sessions.tick(id);
    await settled();
    expect(
      await prisma.tradingSession.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ spotted: {}, scoutedAt: expect.any(Date) });

    // BTC opens up (up 8% today): a few minutes on, the scout is woken with it.
    PREV_DAY.BTC = '92500';
    app.get(Hyperliquid).forgetMarkets('');
    answers = ['BTC ran already: letting it go.'];
    const back = new Date(Date.now() - 3 * 60_000);
    await prisma.tradingSession.update({
      where: { id },
      data: { scoutedAt: back },
    });
    try {
      await sessions.tick(id);
      await settled();
      const all = await wakes(me.conversationId);
      expect(all).toHaveLength(before + 1);
      expect(all.at(-1)).toMatch(
        /^\*\*Opening up\*\* · On Hyperliquid, outside the session:\n- BTC: up 8\.1% in 24 hours, \$1000M traded today\n@mak: worth a look\? Add the ones that are and bring them to Koko and Boki, or let them go\.$/,
      );
      // Spotted once: not brought up again while it stays notable.
      await prisma.tradingSession.update({
        where: { id },
        data: { scoutedAt: back },
      });
      await sessions.tick(id);
      await settled();
      expect(await wakes(me.conversationId)).toHaveLength(before + 1);

      // ETH, the session's own, ran 2.6% in the last quarter hour: the analyst is woken.
      app.get(MarketTape).remember({
        at: Date.now() - 16 * 60_000,
        prices: new Map([['ETH', 3900]]),
      });
      answers = ['ETH pulled up hard: watching for a retest of $3,950.'];
      await prisma.tradingSession.update({
        where: { id },
        data: { scoutedAt: back },
      });
      await sessions.tick(id);
      await settled();
      expect((await wakes(me.conversationId)).at(-1)).toBe(
        '**On the move** · ETH is up 2.6% in 15 minutes.\n@koko: a setup now (with the move, or against it), or move a watch closer?',
      );
      // Raised once: not again within the half hour.
      await prisma.tradingSession.update({
        where: { id },
        data: { scoutedAt: back },
      });
      await sessions.tick(id);
      await settled();
      expect(await wakes(me.conversationId)).toHaveLength(before + 2);
    } finally {
      delete PREV_DAY.BTC;
      app.get(Hyperliquid).forgetMarkets('');
    }
  });

  it("refuses a session it can't run, and stops when the user says", async () => {
    const me = await account('refuse');
    await me.start(setup(me, { roles: { [me.byName.koko]: 'analyst' } }), 400);
    await me.start(
      setup(me, { rules: { ...setup(me).rules, maxLeverage: 0 } }),
      400,
    );
    await me.start(
      setup(me, { rules: { ...setup(me).rules, markets: ['NOPE'] } }),
      400,
    );
    await me.start(
      setup(me, { briefs: { [me.byName.tiko]: 'x'.repeat(601) } }),
      400,
    );
    expect((await me.current()).body).toEqual({});

    answers = ['Waiting.', 'Waiting.', 'Waiting.'];
    const started = await me.start(setup(me));
    await settled();
    // One at a time in a chat.
    await me.start(setup(me), 409);

    // Changed while it runs: limits, risk level, an agent's words, its length; the chat is told.
    const id = started.body.id as string;
    const changed = await me.update(id, {
      rules: { ...setup(me).rules, maxLeverage: 2, riskLevel: 30 },
      briefs: { [me.byName.tiko]: 'Only trade BTC.' },
      minutes: 180,
    });
    expect(changed.body.rules).toMatchObject({
      markets: ['BTC', 'ETH'],
      maxLeverage: 2,
      riskLevel: 30,
    });
    expect(
      new Date(changed.body.endsAt as string).getTime() -
        new Date(changed.body.startedAt as string).getTime(),
    ).toBe(180 * 60_000);
    expect(
      (changed.body.members as { name: string; brief: string }[]).find(
        (m) => m.name === 'tiko',
      )?.brief,
    ).toBe('Only trade BTC.');
    const told = (await messages(me.conversationId))
      .map(textOf)
      .find((t) => t.includes('Session settings changed'));
    expect(told).toContain('leverage, at most: 5x → 2x');
    expect(told).toContain('risk level: off → 30%');
    // Out of bounds, or a brief for someone not in the crew, is refused.
    await me.update(id, { rules: { ...setup(me).rules, riskLevel: 120 } }, 400);
    await me.update(id, { briefs: { [me.byName.koko]: 'Hi' } }, 200);
    await me.update(
      id,
      { briefs: { '00000000-0000-4000-8000-000000000000': 'Hi' } },
      400,
    );

    // The crew changes too: one joins, one sits out; it needs a trader, and the group's agents only.
    const recrewed = await me.update(id, {
      roles: {
        [me.byName.koko]: 'analyst',
        [me.byName.tiko]: 'trader',
        [me.byName.mak]: 'scout',
      },
    });
    expect(
      (recrewed.body.members as { name: string; role: string }[])
        .map((m) => `${m.name}:${m.role}`)
        .sort(),
    ).toEqual(['koko:analyst', 'mak:scout', 'tiko:trader']);
    const recrew = (await messages(me.conversationId))
      .map(textOf)
      .filter((t) => t.includes('Session settings changed'))
      .at(-1);
    expect(recrew).toContain('@mak joins as scout');
    expect(recrew).toContain('@boki sits out');
    await me.update(id, { roles: { [me.byName.koko]: 'analyst' } }, 400);
    await me.update(
      id,
      {
        roles: {
          [me.byName.tiko]: 'trader',
          '00000000-0000-4000-8000-000000000000': 'scout',
        },
      },
      400,
    );

    const stopped = await me.stop(started.body.id as string);
    expect(stopped.body).toMatchObject({
      status: 'ended',
      endReason: 'stopped',
    });
    expect(await sessions.tick(started.body.id as string)).toBeNull();
    // Over: it can't be changed any more.
    await me.update(id, { minutes: 300 }, 409);

    // Stopped: it can be picked up again, for the time it had left.
    answers = ['Back on it.', 'Back on it.', 'Back on it.'];
    const resumed = await http()
      .post(`/organisations/${me.orgId}/trading-sessions/${id}/resume`)
      .auth(me.token, auth)
      .expect(200);
    expect(resumed.body).toMatchObject({ status: 'running', endReason: null });
    expect(new Date(resumed.body.endsAt as string).getTime()).toBeGreaterThan(
      Date.now() + 60 * 60_000,
    );
    await settled();
    expect(
      (await messages(me.conversationId))
        .map(textOf)
        .some((t) => t.includes('**Trading session resumed**')),
    ).toBe(true);
    // Running: nothing to resume.
    await http()
      .post(`/organisations/${me.orgId}/trading-sessions/${id}/resume`)
      .auth(me.token, auth)
      .expect(409);

    // Paused: no rounds, the clock stopped; continued, its end moves on.
    const act = (what: string, code: number) =>
      http()
        .post(`/organisations/${me.orgId}/trading-sessions/${id}/${what}`)
        .auth(me.token, auth)
        .expect(code);
    await act('continue', 409);
    const paused = await act('pause', 200);
    expect(paused.body).toMatchObject({ status: 'paused', nextRoundAt: null });
    expect(paused.body.pausedAt).toEqual(expect.any(String));
    await act('pause', 409);
    await act('resume', 409);
    await me.update(id, { minutes: 300 }, 409);
    await settled();
    const continued = await act('continue', 200);
    expect(continued.body).toMatchObject({ status: 'running', pausedAt: null });
    expect(
      new Date(continued.body.endsAt as string).getTime(),
    ).toBeGreaterThanOrEqual(new Date(paused.body.endsAt as string).getTime());
    await settled();
    const said = (await messages(me.conversationId)).map(textOf);
    expect(said.some((t) => t.includes('**Session paused.**'))).toBe(true);
    expect(said.some((t) => t.includes('**Session continued**'))).toBe(true);
    // Stopped while paused: it ends like any other.
    await act('pause', 200);
    await me.stop(id);

    // It's in the group's list, and opens again from there (someone else's doesn't).
    const list = await me.history();
    expect(list.body).toEqual([
      expect.objectContaining({ id: started.body.id, status: 'ended' }),
    ]);
    const again = await me.one(started.body.id as string);
    expect(again.body).toMatchObject({
      id: started.body.id,
      status: 'ended',
      endReason: 'stopped',
    });
    const other = await account('refuse-other');
    await other.one(started.body.id as string, 404);
  });

  it('deletes a session and its part of the chat, stopping it first, and keeps what was said around it', async () => {
    const me = await account('delete');
    const say = (text: string, createdAt: Date) =>
      prisma.message.create({
        data: {
          conversationId: me.conversationId,
          role: 'USER',
          parts: [{ type: 'text', text }],
          status: 'DONE',
          createdAt,
        },
      });
    await say('Before the session.', new Date(Date.now() - 60_000));
    answers = [
      'BTC is trending: long above 100k. @tiko',
      'Fine by me.',
      {
        toolCalls: [
          {
            id: 'propose',
            name: 'session_propose_trade',
            input: {
              market: 'btc',
              side: 'long',
              marginUsd: 100,
              leverage: 2,
              reason: 'Trend.',
            },
          },
        ],
      },
      'Proposed. @boki',
      {
        toolCalls: [
          {
            id: 'review',
            name: 'session_review_trade',
            input: { approve: true, note: 'OK.' },
          },
        ],
      },
      '@tiko open.',
      'Thanks.',
    ];
    const id = (await me.start(setup(me))).body.id as string;
    await settled();
    expect(await prisma.sessionTrade.count({ where: { sessionId: id } })).toBe(
      1,
    );
    const during = (await messages(me.conversationId)).length;
    expect(during).toBeGreaterThan(5);

    // Still running, with a position open: stopped (closed), then deleted.
    await http()
      .delete(`/organisations/${me.orgId}/trading-sessions/${id}`)
      .auth(me.token, auth)
      .expect(204);
    expect(await prisma.tradingSession.count({ where: { id } })).toBe(0);
    expect(await prisma.sessionTrade.count({ where: { sessionId: id } })).toBe(
      0,
    );
    expect(
      await prisma.sessionProposal.count({ where: { sessionId: id } }),
    ).toBe(0);
    expect((await messages(me.conversationId)).map(textOf)).toEqual([
      'Before the session.',
    ]);
    expect((await me.current()).body).toEqual({});

    // What the user says after a session ends stays when it's deleted.
    answers = ['Waiting.', 'Waiting.', 'Waiting.'];
    const next = (await me.start(setup(me))).body.id as string;
    await settled();
    await me.stop(next);
    await say('After the session.', new Date());
    await http()
      .delete(`/organisations/${me.orgId}/trading-sessions/${next}`)
      .auth(me.token, auth)
      .expect(204);
    expect((await messages(me.conversationId)).map(textOf)).toEqual([
      'Before the session.',
      'After the session.',
    ]);
    // Someone else's, or gone: not found.
    await http()
      .delete(`/organisations/${me.orgId}/trading-sessions/${next}`)
      .auth(me.token, auth)
      .expect(404);
  });

  it('trades live on Hyperliquid (a crew without a risk manager opens itself), and closes it all at the end', async () => {
    const me = await account('live', true);
    answers = [
      'ETH looks strong. @tiko',
      {
        toolCalls: [
          {
            id: 'open',
            name: 'session_open_position',
            input: {
              market: 'ETH',
              side: 'long',
              marginUsd: 100,
              leverage: 4,
              reason: 'Strength.',
            },
          },
        ],
      },
      'Long ETH live.',
    ];
    const started = await me.start(
      setup(me, {
        mode: 'live',
        budgetUsd: 500,
        roles: {
          [me.byName.koko]: 'analyst',
          [me.byName.tiko]: 'trader',
        },
      }),
    );
    await settled();
    const order = exchanged.find(
      (a) =>
        a.type === 'order' && (a.orders as { r: boolean }[]).some((o) => !o.r),
    ) as {
      orders: { a: number; b: boolean; s: string; r: boolean; t: unknown }[];
    };
    expect(order).toBeDefined();
    // The entry, and its stop at the session's limit, on the exchange.
    expect(order.orders[0]).toMatchObject({ a: 1, b: true, s: '0.1' });
    expect(order.orders[1]).toMatchObject({ a: 1, b: false, r: true });
    expect(positions).toEqual([
      expect.objectContaining({ coin: 'ETH', szi: '0.1' }),
    ]);
    const [trade] = await prisma.sessionTrade.findMany({
      where: { sessionId: started.body.id as string },
    });
    expect(trade).toMatchObject({ market: 'ETH', status: 'open' });
    expect(trade.positionId).not.toBeNull();

    // Another live session on the same account can't use what this one put
    // up: it waits for the difference (5000 free, 400 of it set aside here).
    const { body: second } = await http()
      .post(`/organisations/${me.orgId}/team-chats`)
      .auth(me.token, auth)
      .send({ name: 'Second desk', agentIds: [me.byName.tiko] })
      .expect(201);
    const short = await http()
      .post(`/organisations/${me.orgId}/trading-sessions`)
      .auth(me.token, auth)
      .send({
        ...setup(me, {
          mode: 'live',
          budgetUsd: 4900,
          roles: { [me.byName.tiko]: 'trader' },
        }),
        teamChatId: second.id,
      })
      .expect(201);
    expect(short.body).toMatchObject({
      status: 'funding',
      funding: { amountUsd: 301 },
    });
    await me.stop(short.body.id as string);

    // Stopped by the user: the position is closed on Hyperliquid.
    move({ ETH: '4100' });
    fills = [
      {
        coin: 'ETH',
        px: '4100',
        sz: '0.1',
        side: 'A',
        time: Date.now(),
        startPosition: '0.1',
        dir: 'Close Long',
        closedPnl: '10',
        hash: '0x1',
        oid: 9,
        crossed: true,
        fee: '0.18',
        tid: 1,
        feeToken: 'USDC',
      },
    ];
    const stopped = await me.stop(started.body.id as string);
    expect(positions).toEqual([]);
    expect(stopped.body.trades[0]).toMatchObject({
      market: 'ETH',
      status: 'closed',
      closedBy: 'session_end',
    });
    expect(stopped.body.trades[0].pnlUsd).toBeGreaterThan(0);

    // Nothing free on Hyperliquid: it waits for USDC on Base, asks for it in
    // the chat, moves it over itself once it's there, and starts once it's credited.
    withdrawable = '0';
    const hyperliquid = app.get(Hyperliquid);
    let onBase = 0;
    const walletUsdc = vi
      .spyOn(hyperliquid, 'walletUsdc')
      .mockImplementation(() =>
        Promise.resolve({ address: ADDRESS, network: 'Base', usdc: onBase }),
      );
    const deposit = vi.spyOn(hyperliquid, 'deposit').mockResolvedValue({
      deposited: '11 USDC from Base',
      arrives: 'on Hyperliquid in about 20 seconds',
      link: 'https://basescan.org/tx/0xabc',
      bridged: { link: 'https://basescan.org/tx/0xabc', note: '' },
    });
    const waiting = await me.start(
      setup(me, {
        mode: 'live',
        budgetUsd: 10,
        roles: { [me.byName.tiko]: 'trader' },
      }),
    );
    expect(waiting.body).toMatchObject({
      status: 'funding',
      funding: {
        stage: 'waiting',
        address: ADDRESS,
        network: 'Base',
        amountUsd: 11,
      },
    });
    const fundingId = waiting.body.id as string;
    // One at a time in a chat, a waiting one included.
    await me.start(setup(me, { mode: 'live', budgetUsd: 10 }), 409);
    expect(
      (await messages(me.conversationId))
        .map(textOf)
        .some((t) => t.includes('Send **11 USDC on Base**')),
    ).toBe(true);
    // Not there yet: nothing sent.
    await sessions.tick(fundingId);
    expect(deposit).not.toHaveBeenCalled();
    // It arrives: moved over, once, from Base.
    onBase = 11;
    await Promise.all([sessions.tick(fundingId), sessions.tick(fundingId)]);
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(deposit.mock.calls[0][2]).toMatchObject({
      amount: '11',
      network: 'base',
    });
    expect((await me.one(fundingId)).body.funding).toMatchObject({
      stage: 'crediting',
      link: 'https://basescan.org/tx/0xabc',
    });
    // Credited on Hyperliquid: trading starts, for its full length from now.
    withdrawable = '10.5';
    answers = ['Watching.'];
    await sessions.tick(fundingId);
    await settled();
    const begun = await me.one(fundingId);
    expect(begun.body).toMatchObject({ status: 'running', funding: null });
    expect(
      new Date(begun.body.endsAt as string).getTime() -
        new Date(begun.body.startedAt as string).getTime(),
    ).toBe(120 * 60_000);
    await me.stop(fundingId);

    // Called off while it waits: ended, nothing traded, nothing sent.
    withdrawable = '0';
    onBase = 0;
    deposit.mockClear();
    const called = await me.start(
      setup(me, {
        mode: 'live',
        budgetUsd: 10,
        roles: { [me.byName.tiko]: 'trader' },
      }),
    );
    const off = await me.stop(called.body.id as string);
    expect(off.body).toMatchObject({ status: 'ended', endReason: 'stopped' });
    expect(deposit).not.toHaveBeenCalled();
    expect(
      (await messages(me.conversationId))
        .map(textOf)
        .some((t) =>
          t.includes("**Live session didn't start.** You called it off."),
        ),
    ).toBe(true);
    walletUsdc.mockRestore();
    deposit.mockRestore();
    withdrawable = '5000';

    // Liquidated on Hyperliquid: the chat is told, and the crew woken, like a stop.
    move({ ETH: '4000' });
    fills = [];
    answers = [
      'ETH again. @tiko',
      {
        toolCalls: [
          {
            id: 'open-again',
            name: 'session_open_position',
            input: {
              market: 'ETH',
              side: 'long',
              marginUsd: 100,
              leverage: 4,
              reason: 'Strength.',
            },
          },
        ],
      },
      'Long ETH live.',
    ];
    const again = await me.start(
      setup(me, {
        mode: 'live',
        budgetUsd: 500,
        roles: {
          [me.byName.koko]: 'analyst',
          [me.byName.tiko]: 'trader',
        },
      }),
    );
    await settled();
    expect(positions).toEqual([expect.objectContaining({ coin: 'ETH' })]);
    positions = [];
    fills = [
      {
        coin: 'ETH',
        px: '3200',
        sz: '0.1',
        side: 'A',
        time: Date.now(),
        startPosition: '0.1',
        dir: 'Close Long',
        closedPnl: '-80',
        hash: '0x2',
        oid: 11,
        crossed: true,
        fee: '0.1',
        tid: 2,
        feeToken: 'USDC',
        liquidation: {
          liquidatedUser: ADDRESS,
          markPx: '3200',
          method: 'market',
        },
      },
    ];
    answers = ['Too much leverage: cutting size.'];
    await sessions.tick(again.body.id as string);
    await settled();
    const [liquidated] = await prisma.sessionTrade.findMany({
      where: { sessionId: again.body.id as string },
    });
    expect(liquidated).toMatchObject({
      status: 'closed',
      closedBy: 'liquidated',
    });
    expect(
      (await messages(me.conversationId))
        .map(textOf)
        .some((t) => t.includes('**Liquidated:** the long ETH')),
    ).toBe(true);
    await me.stop(again.body.id as string);
  });
});
