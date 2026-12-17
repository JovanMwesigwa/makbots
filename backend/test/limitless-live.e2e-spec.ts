import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { decodeFunctionData, erc20Abi, getAddress, parseAbi } from 'viem';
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
import { LimitlessApi } from '../src/integrations/limitless/limitless.api.js';
import type { LimitlessMarket } from '../src/integrations/limitless/limitless-markets.js';
import {
  LimitlessPartner,
  type LimitlessOrder,
} from '../src/integrations/limitless/limitless-partner.js';
import {
  PredictionSettleQueue,
  type SettleCheck,
} from '../src/integrations/predictions/prediction-settle-queue.js';
import { EvmChains } from '../src/integrations/wallet/evm-chains.js';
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

const APP_ID = 'user-privy-app-lm-live';
const APP_SECRET = 'privy_app_secret_users_own_lm_1234';
const ADDRESS = '0x3333333333333333333333333333333333333333';
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const CTF = '0xC9c98965297Bc527861c898329Ee280632B76e18';
const EXCHANGE = '0x05c748E2f4DcDe0ec9Fa8DDc40DE6b867f923fa5';
const FEE_MODULE = '0x7B6ffe5bA8B5ec7afB0AaBaE629D12dA5bC62565';
const SIGNING_MESSAGE =
  'Welcome to Limitless Exchange!\n\nSignature is required.\n\nNonce: 0xabc';

/** One BTC market on Limitless's first exchange. */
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
  tokens: { yes: '1001', no: '1002' },
  volumeFormatted: '900',
  conditionId: `0x${'ab'.repeat(32)}`,
  venue: {
    exchange: EXCHANGE,
    adapter: null,
    feeModule: FEE_MODULE,
    feeModuleType: 'COLLATERAL',
  },
};

class FakeLimitlessApi {
  async search() {
    return [btc];
  }
  async trending() {
    return [btc];
  }
  async market(slug: string) {
    if (slug === btc.slug) return btc;
    throw new Error('no such market');
  }
  async book() {
    // Yes: 10 shares at 0.61, then plenty at 0.62; buyers at 0.59.
    return {
      asks: [
        { price: 0.61, size: 10_000_000 },
        { price: 0.62, size: 1_000_000_000 },
      ],
      bids: [{ price: 0.59, size: 1_000_000_000 }],
    };
  }
  async history() {
    return [];
  }
}

/** Limitless's partner API, faked: makbots' token on or off, accounts and orders. */
class FakePartner {
  configured = true;
  accounts = new Map<string, number>();
  made: { account: string; message: string; signature: string }[] = [];
  orders: {
    order: LimitlessOrder;
    profileId: number;
    marketSlug: string;
    orderType: string;
  }[] = [];
  reset() {
    this.configured = true;
    this.accounts.clear();
    this.made = [];
    this.orders = [];
  }
  async signingMessage() {
    return SIGNING_MESSAGE;
  }
  async findAccount(account: string) {
    return this.accounts.get(account.toLowerCase()) ?? null;
  }
  async createAccount(proof: {
    account: string;
    message: string;
    signature: string;
  }) {
    this.made.push(proof);
    this.accounts.set(proof.account.toLowerCase(), 77);
    return 77;
  }
  async order(body: FakePartner['orders'][number]) {
    this.orders.push(body);
    const { order } = body;
    // Fills whole, at 0.615 a share on average when buying, 0.59 selling.
    const contracts = order.side === 0 ? order.takerAmount : order.makerAmount;
    const usd =
      order.side === 0
        ? Math.round(contracts * 0.615)
        : Math.round(contracts * 0.59);
    return {
      matched: true,
      settlementStatus: 'MINED',
      totalsRaw: {
        contractsGross: String(contracts),
        contractsNet: String(contracts),
        usdGross: String(usd),
        usdNet: String(usd),
      },
    };
  }
}
const partner = new FakePartner();

// Off for now: Limitless isn't an app or a venue (LIMITLESS_ON).
describe.skipIf(!LIMITLESS_ON)('Limitless live bets (e2e)', () => {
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
  /** What the wallet was asked to sign or send, in order. */
  const rpc: Record<string, unknown>[] = [];
  const policies: {
    rules: { name: string; method: string; conditions: { value: unknown }[] }[];
  }[] = [];
  const http = () => request(app.getHttpServer());

  /** The user's own Privy app: the wallet, its policy, and what it signs and sends. */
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
          rpc.push(body!);
          const asked = body!.method as string;
          if (asked === 'personal_sign')
            return Response.json({
              method: asked,
              data: { signature: '0xsignedin', encoding: 'hex' },
            });
          if (asked === 'eth_signTypedData_v4')
            return Response.json({
              method: asked,
              data: { signature: '0xorder', encoding: 'hex' },
            });
          return Response.json({
            method: 'eth_sendTransaction',
            data: { hash: `0xtx${rpc.length}`, caip2: body!.caip2 },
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
      data: { tools: ['wallet', 'limitless'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await http()
      .put('/integrations/wallet/keys')
      .auth(token, { type: 'bearer' })
      .send({ appId: APP_ID, appSecret: APP_SECRET })
      .expect(200);
    await http()
      .put(`/integrations/limitless/grants/${agentId}`)
      .auth(token, { type: 'bearer' })
      .send({ permissions: ['read', 'paper', 'trade'] })
      .expect(200);
    await http()
      .put(`/integrations/predictions/limitless/rules/${agentId}`)
      .auth(token, { type: 'bearer' })
      .send({
        maxBetUsd: 25,
        maxDailyUsd: 40,
        maxOpenUsd: 100,
        autonomy: 'autopilot',
      })
      .expect(200);
    return { token, orgId, agentId, userId: user.id };
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      send: (id: string, text: string) =>
        http()
          .post(`${base}/${id}/messages`)
          .auth(token, { type: 'bearer' })
          .send({ text, timeZone: 'Europe/Berlin' })
          .expect(202),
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
      decide: (id: string, approvalId: string, approved: boolean) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send({ approved }),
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
      .overrideProvider(LimitlessApi)
      .useValue(new FakeLimitlessApi())
      .overrideProvider(LimitlessPartner)
      .useValue(partner)
      .overrideProvider(EvmChains)
      .useValue({
        // 20 USDC on Base.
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
        // Nothing approved yet; the shares not approved either.
        allowance: async () => 0n,
        read: async () => false,
      })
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
    partner.reset();
    rpc.length = 0;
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

  const BET = {
    venue: 'limitless',
    marketId: btc.slug,
    outcome: 'Yes',
    amountUsd: 10,
  };

  it('asks to set the account up in the chat, makes it for the Privy wallet, then bets with orders the wallet signed', async () => {
    const me = await account('lm-live');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'b-1', name: 'prediction_bet', input: BET }] },
    ];
    await c.send(id, 'Bet $10 on BTC above 120k on Limitless');
    const [, asked] = await c.settled(id, 2);
    const card = output(asked, 'prediction_bet')!;
    // Not told to go somewhere: asked, with a card to set it up right here.
    expect(card).toMatchObject({
      action: 'request_setup',
      status: 'pending',
      input: { integration: 'limitless' },
      title: 'Set up your Limitless account for live bets',
    });
    expect(partner.orders).toEqual([]);
    expect(
      await prisma.limitlessAccount.count({ where: { userId: me.userId } }),
    ).toBe(0);

    // The card's button: one click makes the account for the wallet.
    const made = await http()
      .post('/integrations/limitless/account')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(made.body).toEqual({
      connected: true,
      available: true,
      profileId: 77,
      account: ADDRESS,
      balanceUsd: 20,
      link: `https://basescan.org/address/${ADDRESS}`,
    });
    expect(partner.made).toEqual([
      {
        account: getAddress(ADDRESS),
        message: SIGNING_MESSAGE,
        signature: '0xsignedin',
      },
    ]);
    expect(rpc[0]).toMatchObject({ method: 'personal_sign' });
    // The wallet may sign Limitless's sign-in and its orders.
    const rules = policies.at(-1)!.rules;
    expect(rules.find((r) => r.name === 'Limitless sign-in')).toMatchObject({
      method: 'personal_sign',
      conditions: [{ value: 'Welcome to Limitless Exchange!' }],
    });
    expect(
      rules
        .find((r) => r.name === 'Limitless orders, exchange 1')!
        .conditions.map((c) => c.value),
    ).toEqual([EXCHANGE, '8453']);
    // Again: found, not made twice.
    await http()
      .post('/integrations/limitless/account')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(partner.made).toHaveLength(1);

    // Set up: the card approves, and the agent carries on and bets.
    rpc.length = 0;
    answers = [
      { toolCalls: [{ id: 'b-2', name: 'prediction_bet', input: BET }] },
      'Placed.',
    ];
    const decided = await c.decide(id, card.approvalId as string, true);
    expect(decided.status).toBe(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[2], 'prediction_bet')).toMatchObject({
      paper: false,
      position: {
        venue: 'limitless',
        outcome: 'Yes',
        paper: false,
        status: 'open',
      },
    });
    // First the wallet lets the exchange and its fee module use its USDC.
    const sends = rpc.filter((r) => r.method === 'eth_sendTransaction');
    expect(
      sends.map((s) => {
        const tx = (
          s.params as { transaction: { to: string; data: `0x${string}` } }
        ).transaction;
        const call = decodeFunctionData({ abi: erc20Abi, data: tx.data });
        return [tx.to.toLowerCase(), (call.args as [string])[0].toLowerCase()];
      }),
    ).toEqual([
      [USDC_BASE.toLowerCase(), EXCHANGE.toLowerCase()],
      [USDC_BASE.toLowerCase(), FEE_MODULE.toLowerCase()],
    ]);
    // Then it signs the order for the market's exchange, on Base.
    const signed = rpc.find((r) => r.method === 'eth_signTypedData_v4')!;
    expect(
      (signed.params as { typed_data: { domain: unknown } }).typed_data.domain,
    ).toEqual({
      name: 'Limitless CTF Exchange',
      version: '1',
      chainId: 8453,
      verifyingContract: EXCHANGE,
    });
    // A fill-and-kill buy on the account's behalf, at most 2 cents past the
    // worst ask it walks (0.62): $10 buys 15.625 shares at 0.64, at most.
    expect(partner.orders).toHaveLength(1);
    expect(partner.orders[0]).toMatchObject({
      profileId: 77,
      marketSlug: btc.slug,
      orderType: 'FAK',
      order: {
        maker: getAddress(ADDRESS),
        signer: getAddress(ADDRESS),
        tokenId: '1001',
        side: 0,
        price: 0.64,
        makerAmount: 10_000_000,
        takerAmount: 15_625_000,
        feeRateBps: 0,
        signatureType: 0,
        signature: '0xorder',
      },
    });
    expect(settles).toHaveLength(1);

    // Selling from the app: the wallet lets the exchange move its shares first.
    const { body: positions } = await http()
      .get('/integrations/predictions/positions')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    const position = (positions.open as { id: string; venue: string }[]).find(
      (p) => p.venue === 'limitless',
    )!;
    rpc.length = 0;
    await http()
      .post(`/integrations/predictions/positions/${position.id}/sell`)
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    const approval = rpc.find((r) => r.method === 'eth_sendTransaction')!;
    const tx = (
      approval.params as { transaction: { to: string; data: `0x${string}` } }
    ).transaction;
    expect(tx.to.toLowerCase()).toBe(CTF.toLowerCase());
    expect(
      decodeFunctionData({
        abi: parseAbi(['function setApprovalForAll(address, bool)']),
        data: tx.data,
      }).args,
    ).toEqual([getAddress(EXCHANGE), true]);
    expect(partner.orders.at(-1)).toMatchObject({
      orderType: 'FAK',
      order: { side: 1, tokenId: '1001', makerAmount: 15_625_000 },
    });
  });

  it('is off until makbots is a Limitless partner: no account, and the agent offers practice bets', async () => {
    partner.configured = false;
    const me = await account('lm-off');
    const { body } = await http()
      .get('/integrations/limitless/account')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body).toEqual({ connected: false, available: false });
    await http()
      .post('/integrations/limitless/account')
      .auth(me.token, { type: 'bearer' })
      .expect(400);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'b-1', name: 'prediction_bet', input: BET }] },
      'Not yet.',
    ];
    await c.send(id, 'Bet $10 on BTC above 120k on Limitless');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'prediction_bet')).toEqual({
      error: expect.stringMatching(
        /Live bets on Limitless aren't available yet/,
      ),
    });
  });
});
