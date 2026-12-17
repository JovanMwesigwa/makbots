import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { decodeFunctionData, erc20Abi, getAddress } from 'viem';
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
import type { BookLevel } from '../src/integrations/predictions/prediction-markets.js';
import type {
  GammaEvent,
  GammaMarket,
} from '../src/integrations/polymarket/polymarket-markets.js';
import { PolymarketApi } from '../src/integrations/polymarket/polymarket.api.js';
import {
  PolymarketClob,
  type BuilderCreds,
  type TypedDataSigner,
} from '../src/integrations/polymarket/polymarket-clob.js';
import { PolymarketTrading } from '../src/integrations/polymarket/polymarket-trading.js';
import { PredictionLive } from '../src/integrations/predictions/prediction-live.js';
import { ToolInputError } from '../src/integrations/integration-tools.js';
import {
  PredictionSettleQueue,
  type SettleCheck,
} from '../src/integrations/predictions/prediction-settle-queue.js';
import { EvmChains } from '../src/integrations/wallet/evm-chains.js';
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

const APP_ID = 'user-privy-app-pm-live';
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
  async trending() {
    return this.search('');
  }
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

const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const DEPOSIT_WALLET = '0xd0d0000000000000000000000000000000000d0d';
const BRIDGE = '0xb0b0000000000000000000000000000000000b0b';
const KEYS = {
  key: 'builder-key-0000-abcd',
  secret: 'builder-secret-0000',
  passphrase: 'builder-pass-0000',
};

/** Polymarket's trading side, faked: an account with pUSD that fills at the asked price cap. */
class FakeClob {
  balance = 100;
  blocked = false;
  approvals = 0;
  opened: { signer: string; key: string; saved: boolean }[] = [];
  buys: { assetId: string; usd: number; maxPrice: number }[] = [];
  sells: { assetId: string; shares: number; minPrice: number }[] = [];
  redeemed: string[] = [];
  reset() {
    this.balance = 100;
    this.blocked = false;
    this.approvals = 0;
    this.opened = [];
    this.buys = [];
    this.sells = [];
    this.redeemed = [];
  }
  async open(
    signer: TypedDataSigner,
    builder: BuilderCreds,
    saved?: { wallet: string },
  ) {
    if (builder.key.startsWith('bad'))
      throw new ToolInputError('Polymarket refused the Builder API key.');
    this.opened.push({
      signer: signer.address,
      key: builder.key,
      saved: !!saved,
    });
    return {
      wallet: DEPOSIT_WALLET,
      credentials: { key: 'clob-key' },
      setupApprovals: async () => {
        this.approvals++;
      },
      balanceUsd: async () => this.balance,
      buy: async (o: { assetId: string; usd: number; maxPrice: number }) => {
        this.buys.push(o);
        this.balance -= o.usd;
        // Fills at 0.615 a share on average.
        return { usd: o.usd, shares: o.usd / 0.615 };
      },
      sell: async (o: {
        assetId: string;
        shares: number;
        minPrice: number;
      }) => {
        this.sells.push(o);
        return { shares: o.shares, usd: o.shares * 0.59 };
      },
      redeem: async (marketId: string) => {
        this.redeemed.push(marketId);
        return '0xredeemed';
      },
    };
  }
  async geoblock() {
    return { blocked: this.blocked, country: this.blocked ? 'US' : 'UG' };
  }
  async bridgeAddress(wallet: string) {
    expect(wallet).toBe(DEPOSIT_WALLET);
    return BRIDGE;
  }
}
const clob = new FakeClob();

describe('Polymarket live bets (e2e)', () => {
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
  /** The policies put on the wallet, newest last. */
  /** What the wallet sent. */
  const sent: Record<string, unknown>[] = [];
  const policies: {
    rules: { name: string; conditions: { value: unknown }[] }[];
  }[] = [];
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
        if (url.pathname === '/v1/policies' && method === 'POST') {
          policies.push(body as (typeof policies)[number]);
          return Response.json({ ...body, id: 'policy-1' });
        }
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
        if (url.pathname === '/v1/wallets/wallet-1/rpc') {
          sent.push(body!);
          return Response.json({
            method: 'eth_sendTransaction',
            data: { hash: '0xdeposit', caip2: body!.caip2 },
          });
        }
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
      .send({ permissions: ['read', 'paper', 'trade', 'funds'] })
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
      approve: (id: string, approvalId: string, input?: object) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send({ approved: true, ...(input && { input }) })
          .expect(201),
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
      .overrideProvider(EvmChains)
      .useValue({
        // 20 USDC on Base, nothing elsewhere.
        balances: async (
          _network: unknown,
          _wallet: string,
          tokens: { address: string }[],
        ) => ({
          native: 0n,
          tokens: Object.fromEntries(
            tokens.map((t) => [
              t.address.toLowerCase(),
              t.address.toLowerCase() === USDC_BASE.toLowerCase()
                ? 20_000_000n
                : 0n,
            ]),
          ),
        }),
        tokenInfo: async () => {
          throw new Error('No token there.');
        },
        simulate: async () => ({ ok: true, changes: {} }),
        confirmed: async () => true,
        allowance: async () => 0n,
      })
      .overrideProvider(PolymarketClob)
      .useValue(clob)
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
    clob.reset();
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

  const RULES = {
    maxBetUsd: 25,
    maxDailyUsd: 40,
    maxOpenUsd: 100,
    autonomy: 'autopilot',
  };

  async function connected(label: string) {
    const me = await account(label);
    const { body } = await http()
      .post('/integrations/polymarket/account')
      .auth(me.token, { type: 'bearer' })
      .send(KEYS)
      .expect(200);
    return { ...me, view: body as Record<string, unknown> };
  }

  it('connects the account with the Builder key: Deposit Wallet, allowances, deposit address, the wallet allowed to sign', async () => {
    const me = await account('pm-connect');
    await http()
      .post('/integrations/polymarket/account')
      .auth(me.token, { type: 'bearer' })
      .send({ ...KEYS, key: 'bad-builder-key' })
      .expect(400);
    const { body } = await http()
      .post('/integrations/polymarket/account')
      .auth(me.token, { type: 'bearer' })
      .send(KEYS)
      .expect(200);
    expect(body).toEqual({
      connected: true,
      keyHint: 'abcd',
      signer: ADDRESS,
      depositWallet: DEPOSIT_WALLET,
      bridgeAddress: BRIDGE,
      ready: true,
      balanceUsd: 100,
      link: `https://polygonscan.com/address/${DEPOSIT_WALLET}`,
    });
    expect(JSON.stringify(body)).not.toContain(KEYS.secret);
    expect(clob.approvals).toBe(1);
    // The wallet's policy now lets it sign the Deposit Wallet's batches.
    const rules = policies.at(-1)!.rules;
    expect(rules.map((r) => r.name)).toEqual(
      expect.arrayContaining([
        'Polymarket sign-in',
        'Polymarket orders, exchange 1',
        'Polymarket Deposit Wallet',
      ]),
    );
    expect(
      rules
        .find((r) => r.name === 'Polymarket Deposit Wallet')!
        .conditions.map((c) => c.value),
    ).toEqual([DEPOSIT_WALLET, '137']);

    // Connecting again with the same key signs in with what was kept; nothing set up twice.
    await http()
      .post('/integrations/polymarket/account')
      .auth(me.token, { type: 'bearer' })
      .send(KEYS)
      .expect(200);
    expect(clob.opened.at(-1)).toMatchObject({ saved: true });
    expect(clob.approvals).toBe(1);

    await http()
      .delete('/integrations/polymarket/account')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    const after = await http()
      .get('/integrations/polymarket/account')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(after.body).toEqual({ connected: false });
  });

  it('bets nothing without rules, then on autopilot within them, and refuses what goes past them', async () => {
    const me = await connected('pm-live');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const bet = { marketId: '101', outcome: 'Yes', amountUsd: 20 };
    answers = [
      { toolCalls: [{ id: 'b-0', name: 'prediction_bet', input: bet }] },
      'Set your rules first.',
    ];
    await c.send(id, 'Bet $20 on a March cut');
    const [, first] = await c.settled(id, 2);
    expect(output(first, 'prediction_bet')).toMatchObject({
      error: expect.stringMatching(/no betting rules/),
    });
    expect(clob.buys).toEqual([]);

    await http()
      .put(`/integrations/predictions/polymarket/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send(RULES)
      .expect(200);
    answers = [
      { toolCalls: [{ id: 'b-1', name: 'prediction_bet', input: bet }] },
      'Placed.',
    ];
    await c.send(id, 'Now bet it');
    const [, , , placed] = await c.settled(id, 4);
    expect(output(placed, 'prediction_bet')).toMatchObject({
      paper: false,
      autopilot: expect.any(String),
      fill: { usd: 20, partial: false },
      position: { outcome: 'Yes', paper: false, costUsd: 20, status: 'open' },
    });
    // At most 2 cents past the worst ask it walks (0.62).
    expect(clob.buys).toEqual([
      { assetId: 'yes-101', usd: 20, maxPrice: 0.64 },
    ]);
    expect(settles).toHaveLength(1);

    const live = app.get(PredictionLive);
    const reply = {
      organisationId: me.orgId,
      userId: me.userId,
      agentId: me.agentId,
    };
    // Past the day's rule: $20 bet today, $40 a day.
    await expect(
      live.bet(reply, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 25,
      }),
    ).rejects.toThrow(/\$20 is already bet today, so at most \$20 more/);
    // Past one bet's rule.
    await expect(
      live.reviewBet(me.userId, me.agentId, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 30,
      }),
    ).rejects.toThrow(/at most \$25 a bet/);
    // Where Polymarket refuses orders, nothing is placed.
    clob.blocked = true;
    await expect(
      live.bet(reply, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 5,
      }),
    ).rejects.toThrow(
      /doesn't take orders from where makbots' server is \(US\)/,
    );
    clob.blocked = false;
    // More than the account holds.
    clob.balance = 3;
    await expect(
      live.bet(reply, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 5,
      }),
    ).rejects.toThrow(/holds \$3.00 of pUSD/);
    // Paused by the user: no new bets.
    clob.balance = 100;
    await http()
      .post(`/integrations/predictions/polymarket/rules/${me.agentId}/pause`)
      .auth(me.token, { type: 'bearer' })
      .send({ paused: true })
      .expect(200);
    await expect(
      live.bet(reply, {
        venue: 'polymarket',
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 5,
      }),
    ).rejects.toThrow(/paused/);
    expect(clob.buys).toHaveLength(1);
  });

  it('asks first when the user chose "ask", then sells from the app and settles a win once', async () => {
    const me = await connected('pm-ask');
    await http()
      .put(`/integrations/predictions/polymarket/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ ...RULES, autonomy: 'ask' })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const bet = { marketId: '101', outcome: 'Yes', amountUsd: 10 };
    answers = [
      { toolCalls: [{ id: 'b-1', name: 'prediction_bet', input: bet }] },
      'Approve it above.',
    ];
    await c.send(id, 'Bet $10 on a cut');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'prediction_bet')!;
    expect(card).toMatchObject({
      status: 'pending',
      input: {
        marketId: '101',
        outcome: 'Yes',
        amountUsd: 10,
        bet: {
          venue: 'polymarket',
          question: 'Will the Fed cut rates in March?',
          maxPrice: 0.64,
          balanceUsd: 100,
          rules: expect.arrayContaining(['Each bet waits for your approval']),
        },
      },
    });
    expect(clob.buys).toEqual([]);

    answers = ['Placed.'];
    await c.approve(id, card.approvalId as string);
    await c.settled(id, 3);
    expect(clob.buys).toEqual([
      { assetId: 'yes-101', usd: 10, maxPrice: 0.64 },
    ]);

    // Sold from the app: at the bids, at most 2 cents under the worst it walks.
    const { body: positions } = await http()
      .get('/integrations/predictions/positions')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    const live = positions.open.find((p: { paper: boolean }) => !p.paper);
    const { body: sold } = await http()
      .post(`/integrations/predictions/positions/${live.id}/sell`)
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(sold.position).toMatchObject({ status: 'sold', paper: false });
    expect(clob.sells).toEqual([
      { assetId: 'yes-101', shares: 16.26, minPrice: 0.57 },
    ]);

    // Another live bet, decided Yes: redeemed and announced once.
    const svc = app.get(PredictionLive);
    await svc.bet(
      {
        organisationId: me.orgId,
        userId: me.userId,
        agentId: me.agentId,
        conversationId: id,
      },
      { venue: 'polymarket', ...bet },
    );
    expect(await svc.settle(me.userId)).toBe(1);
    market = fed({ closed: true, outcomePrices: '["1", "0"]' });
    expect(await svc.settle(me.userId)).toBe(0);
    expect(await svc.settle(me.userId)).toBe(0);
    expect(clob.redeemed).toEqual(['101']);
    const thread = await c.settled(id, 4);
    const notices = thread
      .flatMap((m) => m.parts)
      .filter((p) => p.text?.startsWith('🎯 Polymarket:'));
    expect(notices).toHaveLength(1);
    expect(notices[0].text).toContain('Your Yes bet won');
  });

  it('adds funds from the wallet on Base through the bridge once approved, to the Deposit Wallet', async () => {
    const me = await connected('pm-fund');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const live = app.get(PolymarketTrading);
    await expect(
      live.reviewDeposit(me.userId, me.agentId, '50'),
    ).rejects.toThrow(/no network holds enough/);
    await expect(
      live.reviewDeposit(me.userId, me.agentId, '2'),
    ).rejects.toThrow(/at least 3 USDC/);
    answers = [
      {
        toolCalls: [
          { id: 'd-1', name: 'prediction_deposit', input: { amount: '10' } },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Add 10 USDC to Polymarket');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'prediction_deposit')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Add 10 USDC to Polymarket from Base',
      input: {
        amount: '10',
        network: 'base',
        checkout: {
          app: 'polymarket',
          from: { key: 'base' },
          to: { key: 'polymarket' },
          recipient: DEPOSIT_WALLET,
          send: { symbol: 'USDC', amount: '10' },
          receive: { symbol: 'pUSD', amount: '10' },
        },
      },
    });
    answers = ['Sent.'];
    await c.approve(id, card.approvalId as string);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'prediction_deposit')).toMatchObject({
      status: 'approved',
      result: { deposited: '10 USDC from Base' },
    });
    const calls = sent.flatMap((s) => {
      const params = s.params as {
        transaction?: { to: string; data: `0x${string}` };
        calls?: { to: string; data: `0x${string}` }[];
      };
      return params.calls ?? (params.transaction ? [params.transaction] : []);
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].to.toLowerCase()).toBe(USDC_BASE.toLowerCase());
    expect(
      decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args,
    ).toEqual([getAddress(BRIDGE), 10_000_000n]);
  });
});
