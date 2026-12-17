import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { decodeFunctionData, erc20Abi, pad } from 'viem';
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
  CCTP_FORWARDER,
  CircleIris,
  DEPOSIT_FOR_BURN_WITH_HOOK,
  forwardHook,
  TOKEN_MESSENGER_V2,
} from '../src/integrations/hyperliquid/hyperliquid-cctp.js';
import {
  PerpsWatchQueue,
  PerpsWatcher,
  type PerpsWatchCheck,
} from '../src/integrations/hyperliquid/perps-watch.js';
import {
  PerpsStrategies,
  PerpsStrategyQueue,
  type StrategyCheck,
} from '../src/integrations/hyperliquid/perps-strategies.js';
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

const APP_ID = 'user-privy-app-hl';
const APP_SECRET = 'privy_app_secret_users_own_hl_1234';
const ADDRESS = '0x1111111111111111111111111111111111111111';
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const irisAsked: number[][] = [];

/** Hyperliquid, faked at the SDK's transport: BTC at $100,000 on the main exchange, GOLD on xyz. */
type Position = {
  coin: string;
  szi: string;
  entryPx: string;
  leverage: number;
};
let positions: Position[] = [];
let fills: Record<string, unknown>[] = [];
let funding: Record<string, unknown>[] = [];

let withdrawable = '1000';
const exchanged: { action: Record<string, unknown>; signature: unknown }[] = [];

const universe = {
  '': [
    { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
    { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
  ],
  xyz: [{ name: 'xyz:GOLD', szDecimals: 4, maxLeverage: 25 }],
} as Record<
  string,
  { name: string; szDecimals: number; maxLeverage: number }[]
>;
const PRICES: Record<string, string> = {
  BTC: '100000',
  ETH: '4000',
  'xyz:GOLD': '2650',
};

const transport = {
  isTestnet: false,
  request: async (endpoint: string, payload: Record<string, unknown>) => {
    if (endpoint === 'info') return info(payload);
    const action = payload.action as Record<string, unknown>;
    exchanged.push({ action, signature: payload.signature });
    if (action.type === 'order') {
      const orders = action.orders as {
        a: number;
        b: boolean;
        s: string;
        r: boolean;
        t: { limit?: { tif: string } };
      }[];
      return {
        status: 'ok',
        response: {
          type: 'order',
          data: {
            statuses: orders.map((o, i) => {
              if (!o.t.limit) return 'waitingForTrigger';
              if (o.t.limit.tif !== 'Ioc') return { resting: { oid: 100 + i } };
              const coin = o.a === 0 ? 'BTC' : o.a === 1 ? 'ETH' : 'xyz:GOLD';
              const signed = Number(o.s) * (o.b ? 1 : -1);
              const held = positions.find((p) => p.coin === coin);
              if (held) {
                held.szi = String(Number(held.szi) + signed);
                if (Number(held.szi) === 0)
                  positions = positions.filter((p) => p !== held);
              } else
                positions.push({
                  coin,
                  szi: String(signed),
                  entryPx: PRICES[coin],
                  leverage: 5,
                });
              return {
                filled: { totalSz: o.s, avgPx: PRICES[coin], oid: 7 + i },
              };
            }),
          },
        },
      };
    }
    return { status: 'ok', response: { type: 'default' } };
  },
};

function info(payload: Record<string, unknown>) {
  const dex = (payload.dex as string | undefined) ?? '';
  switch (payload.type) {
    case 'perpDexs':
      return [
        null,
        {
          name: 'xyz',
          fullName: 'XYZ',
          deployer: ADDRESS,
          oracleUpdater: null,
          feeRecipient: null,
          assetToStreamingOiCap: [],
          assetToFundingMultiplier: [],
        },
      ];
    case 'metaAndAssetCtxs':
      return [
        { universe: universe[dex], marginTables: [] },
        universe[dex].map((m) => ({
          markPx: PRICES[m.name],
          midPx: PRICES[m.name],
          prevDayPx: PRICES[m.name],
          funding: '0.0000125',
          openInterest: '100',
          dayNtlVlm: '1000000',
          oraclePx: PRICES[m.name],
          premium: '0',
          impactPxs: null,
          dayBaseVlm: '10',
        })),
      ];
    case 'clearinghouseState': {
      const mine = positions.filter((p) =>
        dex ? p.coin.startsWith(`${dex}:`) : !p.coin.includes(':'),
      );
      return {
        marginSummary: {
          accountValue: dex ? '0' : withdrawable,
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
        assetPositions: mine.map((p) => {
          const value = Math.abs(Number(p.szi)) * Number(PRICES[p.coin]);
          return {
            type: 'oneWay',
            position: {
              coin: p.coin,
              szi: p.szi,
              leverage: { type: 'isolated', value: p.leverage, rawUsd: '0' },
              entryPx: p.entryPx,
              positionValue: String(value),
              unrealizedPnl: '0',
              returnOnEquity: '0',
              liquidationPx: String(Number(PRICES[p.coin]) * 0.97),
              marginUsed: String(value / p.leverage),
              maxLeverage: 40,
              cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
            },
          };
        }),
        time: Date.now(),
      };
    }
    case 'perpConciseAnnotations':
      return [
        ['xyz:GOLD', { category: 'commodities', keywords: ['xau', 'bullion'] }],
      ];
    case 'candleSnapshot': {
      // An hour's candles rising $10 each, to the price now.
      const req = payload.req as { coin: string; startTime: number };
      const now = Number(PRICES[req.coin]);
      return Array.from({ length: 60 }, (_, i) => {
        const c = now - (59 - i) * 10;
        return {
          t: req.startTime + i * 3_600_000,
          T: req.startTime + (i + 1) * 3_600_000 - 1,
          s: req.coin,
          i: '1h',
          o: String(c - 10),
          c: String(c),
          h: String(c + 20),
          l: String(c - 30),
          v: '12.5',
          n: 100,
        };
      });
    }
    case 'allMids':
      return Object.fromEntries(
        universe[dex].map((m) => [m.name, PRICES[m.name]]),
      );
    case 'frontendOpenOrders':
      return [];
    case 'userFillsByTime':
      return fills;
    case 'userFunding':
      return funding;
    case 'orderStatus':
      return {
        status: 'order',
        order: {
          order: {
            coin: 'BTC',
            side: 'A',
            limitPx: '95000',
            sz: '0',
            oid: payload.oid,
            timestamp: Date.now(),
            origSz: '0.005',
            triggerCondition: 'N/A',
            isTrigger: false,
            triggerPx: '0',
            children: [],
            isPositionTpsl: false,
            reduceOnly: true,
            orderType: 'Market',
            tif: 'FrontendMarket',
            cloid: null,
          },
          status: 'filled',
          statusTimestamp: Date.now(),
        },
      };
    case 'l2Book':
      return {
        coin: payload.coin,
        time: Date.now(),
        levels: [
          [{ px: '99990', sz: '1', n: 2 }],
          [{ px: '100010', sz: '2', n: 3 }],
        ],
      };
    default:
      throw new Error(`The fake Hyperliquid has no ${String(payload.type)}`);
  }
}

class FakeHyperliquidApi extends HyperliquidApi {
  override readonly transport = transport as never;
}

// Perpetuals on Hyperliquid from the user's Privy wallet: rules the user
// sets for the agent first, a position opened once approved (makbots' key
// approved by the wallet the first time), closed from the app, and the
// agent's notice when it closes. Hyperliquid is faked at its transport,
// Privy at fetch.
describe('Hyperliquid perps (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  const checks: PerpsWatchCheck[] = [];
  const ticks: StrategyCheck[] = [];
  const signed: Record<string, unknown>[] = [];
  const sent: Record<string, unknown>[] = [];
  const realFetch = globalThis.fetch;
  const http = () => request(app.getHttpServer());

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
        if (
          url.pathname === '/v1/wallets/wallet-1/rpc' &&
          body!.method === 'eth_signTypedData_v4'
        ) {
          signed.push(body!);
          return Response.json({
            method: 'eth_signTypedData_v4',
            data: { encoding: 'hex', signature: `0x${'11'.repeat(64)}1b` },
          });
        }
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
      data: { tools: ['wallet', 'hyperliquid'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await http()
      .put('/integrations/wallet/keys')
      .auth(token, { type: 'bearer' })
      .send({ appId: APP_ID, appSecret: APP_SECRET })
      .expect(200);
    await http()
      .put(`/integrations/hyperliquid/grants/${agentId}`)
      .auth(token, { type: 'bearer' })
      .send({ permissions: ['trade', 'funds'] })
      .expect(200);
    return { token, orgId, agentId, userId: user.id };
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      base,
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
      approve: (id: string, approvalId: string) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send({ approved: true })
          .expect(201),
      /** Approving with the card changed (its form, or the order ticket). */
      approveWith: (id: string, approvalId: string, input: object) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send({ approved: true, input }),
    };
  }

  /** The tool's last call in the message (earlier ones may have been refused). */
  const output = (m: Message, tool: string) =>
    m.parts.findLast((p) => p.type === `tool-${tool}`)?.output;

  const RULES = {
    markets: ['btc', 'xyz:GOLD'],
    sides: 'both',
    marginMode: 'isolated',
    maxLeverage: 5,
    maxPositionUsd: '1000',
    maxTotalUsd: '1500',
    maxOpenPositions: 2,
    dailyLossUsd: '100',
    requireStopLoss: true,
    strategy: 'Only trade breakouts on the 4h chart.',
  };
  /** The same, with every new position and strategy asked first. */
  const ASK_RULES = { ...RULES, autonomy: 'ask' };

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
      .overrideProvider(CircleIris)
      .useValue({
        // Circle's fees: 1 bp fast, the forwarder 0.2 USDC (0.25 at most).
        fees: async (source: number, destination: number) => {
          irisAsked.push([source, destination]);
          return [
            {
              finalityThreshold: 1000,
              minimumFee: 1,
              forwardFee: { low: 200_000, med: 200_000, high: 250_000 },
            },
            {
              finalityThreshold: 2000,
              minimumFee: 0,
              forwardFee: { low: 200_000, med: 200_000, high: 250_000 },
            },
          ];
        },
      })
      .overrideProvider(PerpsWatchQueue)
      .useValue({ plan: async (c: PerpsWatchCheck) => void checks.push(c) })
      .overrideProvider(PerpsStrategyQueue)
      .useValue({ plan: async (c: StrategyCheck) => void ticks.push(c) })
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
  });

  beforeEach(() => {
    positions = [];
    fills = [];
    funding = [];
    withdrawable = '1000';
    exchanged.length = 0;
    irisAsked.length = 0;
    checks.length = 0;
    ticks.length = 0;
    PRICES.BTC = '100000';
    PRICES['xyz:GOLD'] = '2650';
    // Prices a test moved aren't kept in the markets' cache for the next.
    app.get(Hyperliquid).forgetMarkets('');
    app.get(Hyperliquid).forgetMarkets('xyz');
    signed.length = 0;
    sent.length = 0;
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

  it('opens nothing until the user has set the rules, then takes them once approved', async () => {
    const me = await account('hl-rules');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const open = {
      market: 'BTC',
      side: 'long',
      sizeUsd: '500',
      leverage: 5,
      stopLoss: '98000',
    };
    answers = [
      {
        toolCalls: [
          { id: 'o-1', name: 'hyperliquid_open_position', input: open },
        ],
      },
      {
        toolCalls: [{ id: 'r-1', name: 'hyperliquid_set_rules', input: RULES }],
      },
      'Approve the rules above.',
    ];
    await c.send(id, 'Go long BTC');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'hyperliquid_open_position')).toMatchObject({
      error: expect.stringMatching(/hasn't set this agent's trading rules/),
    });
    const card = output(reply, 'hyperliquid_set_rules')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Set my Hyperliquid trading rules',
      input: { rules: { markets: ['BTC', 'xyz:GOLD'], maxLeverage: 5 } },
    });
    expect(card.detail).toContain('Leverage: up to 5x');
    expect(card.detail).toContain(
      'Strategy: Only trade breakouts on the 4h chart.',
    );

    answers = ['Saved.'];
    await c.approve(id, card.approvalId as string);
    await c.settled(id, 3);
    const { body } = await http()
      .get('/integrations/hyperliquid/rules')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body).toEqual([
      {
        agentId: me.agentId,
        canTrade: true,
        rules: expect.objectContaining({
          markets: ['BTC', 'xyz:GOLD'],
          sides: 'both',
          requireStopLoss: true,
          paused: false,
          // Not chosen on the card: autopilot.
          autonomy: 'autopilot',
        }),
      },
    ]);
  });

  it('opens a long once approved, within the rules: the key approved by the wallet, leverage set, the stop loss with it', async () => {
    const me = await account('hl-open');
    await http()
      .put(`/integrations/hyperliquid/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send(ASK_RULES)
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const tooMuch = {
      market: 'BTC',
      side: 'long',
      sizeUsd: '500',
      leverage: 10,
      stopLoss: '98000',
    };
    const noStop = { market: 'BTC', side: 'long', sizeUsd: '500', leverage: 5 };
    const open = { ...noStop, stopLoss: '98000', takeProfit: '105000' };
    answers = [
      {
        toolCalls: [
          { id: 'o-1', name: 'hyperliquid_open_position', input: tooMuch },
        ],
      },
      {
        toolCalls: [
          { id: 'o-2', name: 'hyperliquid_open_position', input: noStop },
        ],
      },
      {
        toolCalls: [
          { id: 'o-3', name: 'hyperliquid_open_position', input: open },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Long BTC, $500');
    const [, reply] = await c.settled(id, 2);
    const parts = reply.parts.filter(
      (p) => p.type === 'tool-hyperliquid_open_position',
    );
    expect(parts[0].output!.error).toMatch(
      /10x leverage is over the user's limit of 5x/,
    );
    expect(parts[1].output!.error).toMatch(/requires a stop loss/);
    const card = parts[2].output!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Open a 5x long on BTC: 0.005 BTC ($500.00)',
      input: {
        market: 'BTC',
        size: '0.005',
        position: {
          venue: 'hyperliquid',
          side: 'long',
          orderType: 'market',
          size: '0.005',
          unit: 'BTC',
          value: '$500.00',
          leverage: '5x',
          margin: '$100.00',
          marginMode: 'isolated',
          stopLoss: '$98,000',
          takeProfit: '$105,000',
          lossAtStop: 'about -$10.00',
          gainAtTarget: 'about +$25.00',
          available: '$1,000.00',
        },
      },
    });
    // Nothing on Hyperliquid before the user approves.
    expect(exchanged).toHaveLength(0);

    answers = ['Opened.'];
    await c.approve(id, card.approvalId as string);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'hyperliquid_open_position')).toMatchObject({
      status: 'approved',
      result: {
        status: 'opened',
        position: 'long 0.005 BTC',
        averagePrice: '$100,000',
        stopLoss: '$98,000',
      },
    });
    // The trading key approved by the Privy wallet (for Arbitrum's chain
    // id, Hyperliquid's account actions), then the trades signed by it.
    expect(signed).toHaveLength(1);
    expect(signed[0]).toMatchObject({
      params: {
        typed_data: {
          primary_type: 'HyperliquidTransaction:ApproveAgent',
          domain: { name: 'HyperliquidSignTransaction', chainId: 42161 },
        },
      },
    });
    const key = await prisma.hyperliquidAgent.findUniqueOrThrow({
      where: { userId: me.userId },
    });
    expect(key.encryptedKey).not.toMatch(/^0x/);
    expect(exchanged.map((e) => e.action.type)).toEqual([
      'approveAgent',
      'agentEnableDexAbstraction',
      'updateLeverage',
      'order',
    ]);
    expect(exchanged[0].action).toMatchObject({
      agentAddress: key.agentAddress,
      agentName: expect.stringMatching(/^makbots valid_until \d+$/),
    });
    expect(exchanged[2].action).toMatchObject({
      asset: 0,
      isCross: false,
      leverage: 5,
    });
    expect(exchanged[3].action).toMatchObject({
      grouping: 'normalTpsl',
      orders: [
        {
          a: 0,
          b: true,
          p: '101000',
          s: '0.005',
          r: false,
          t: { limit: { tif: 'Ioc' } },
        },
        {
          a: 0,
          b: false,
          s: '0.005',
          r: true,
          t: { trigger: { isMarket: true, triggerPx: '105000', tpsl: 'tp' } },
        },
        {
          a: 0,
          b: false,
          s: '0.005',
          r: true,
          t: { trigger: { isMarket: true, triggerPx: '98000', tpsl: 'sl' } },
        },
      ],
    });
    // Watched from now on.
    expect(checks).toHaveLength(1);
    expect(
      await prisma.perpsPosition.findMany({ where: { userId: me.userId } }),
    ).toMatchObject([
      { market: 'BTC', side: 'long', status: 'open', venue: 'hyperliquid' },
    ]);

    // In the app: the position, then closed by hand (reduce-only, at market).
    const { body } = await http()
      .get('/integrations/hyperliquid/account')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body.account.positions).toMatchObject([
      {
        market: 'BTC',
        isLong: true,
        size: 0.005,
        entryPx: 100000,
        valueUsd: 500,
      },
    ]);
    exchanged.length = 0;
    await http()
      .post('/integrations/hyperliquid/positions/close')
      .auth(me.token, { type: 'bearer' })
      .send({ market: 'BTC' })
      .expect(200);
    expect(exchanged[0].action).toMatchObject({
      type: 'order',
      orders: [{ a: 0, b: false, p: '95000', s: '0.005', r: true }],
    });
    // The key is used again, not approved again.
    expect(signed).toHaveLength(1);

    // The watcher sees it closed and the agent says so in the chat: the
    // result counts both fees and the funding paid while it was open.
    funding = [
      {
        time: Date.now(),
        hash: `0x${'00'.repeat(32)}`,
        delta: {
          type: 'funding',
          coin: 'BTC',
          usdc: '-0.1',
          szi: '0.005',
          fundingRate: '0.0000125',
          nSamples: null,
        },
      },
    ];
    fills = [
      {
        coin: 'BTC',
        px: '100000',
        sz: '0.005',
        side: 'B',
        time: Date.now() - 1000,
        startPosition: '0',
        dir: 'Open Long',
        closedPnl: '0',
        hash: `0x${'00'.repeat(32)}`,
        oid: 8,
        crossed: true,
        fee: '0.25',
        tid: 0,
        feeToken: 'USDC',
        twapId: null,
      },
      {
        coin: 'BTC',
        px: '100500',
        sz: '0.005',
        side: 'A',
        time: Date.now(),
        startPosition: '0.005',
        dir: 'Close Long',
        closedPnl: '2.5',
        hash: `0x${'00'.repeat(32)}`,
        oid: 9,
        crossed: true,
        fee: '0.25',
        tid: 1,
        feeToken: 'USDC',
        twapId: null,
      },
    ];
    expect(await app.get(PerpsWatcher).check(me.userId)).toBeNull();
    const after = await c.settled(id, 4);
    expect(after[3].parts[0].text).toBe(
      'My long on BTC closed at $100,500 (entry $100,000). Result: +$1.90 (fees $0.50, funding -$0.10).',
    );
    // Kept for the app's Closed list.
    const closed = await http()
      .get('/integrations/hyperliquid/positions/closed')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(closed.body).toMatchObject([
      {
        market: 'BTC',
        side: 'long',
        closedBy: 'closed',
        entryPrice: 100000,
        exitPrice: 100500,
        size: 0.005,
        pnlUsd: 1.9,
        feesUsd: 0.5,
        fundingUsd: -0.1,
      },
    ]);
  });

  it('answers quotes, the order book and the account as numbers the chat shows as cards', async () => {
    const me = await account('hl-cards');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'q-1',
            name: 'hyperliquid_markets',
            input: { markets: ['btc', 'xyz:gold'] },
          },
          {
            id: 'q-2',
            name: 'hyperliquid_order_book',
            input: { market: 'BTC' },
          },
          { id: 'q-3', name: 'hyperliquid_account', input: {} },
        ],
      },
      'BTC is near $100k.',
    ];
    await c.send(id, 'BTC and gold, the book, and my account');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'hyperliquid_markets')).toMatchObject({
      shown: expect.any(String),
      venue: 'hyperliquid',
      quotes: [
        {
          market: 'BTC',
          price: 100000,
          change24hPercent: 0,
          fundingHourlyPercent: 0.00125,
          openInterestUsd: 10000000,
          volume24hUsd: 1000000,
          maxLeverage: 40,
        },
        { market: 'xyz:GOLD', price: 2650 },
      ],
    });
    expect(output(reply, 'hyperliquid_order_book')).toMatchObject({
      venue: 'hyperliquid',
      market: 'BTC',
      bids: [{ price: 99990, size: 1, orders: 2 }],
      asks: [{ price: 100010, size: 2, orders: 3 }],
    });
    expect(output(reply, 'hyperliquid_account')).toMatchObject({
      venue: 'hyperliquid',
      account: { accountValue: expect.any(Number), positions: [], orders: [] },
      rulesSet: false,
    });
  });

  it('answers price history as candles with its trend, levels and ATR-sized stops', async () => {
    const me = await account('hl-candles');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'k-1',
            name: 'hyperliquid_candles',
            input: { market: 'btc', count: 60 },
          },
        ],
      },
      'Trending up.',
    ];
    await c.send(id, '/chart BTC');
    const [, reply] = await c.settled(id, 2);
    const out = output(reply, 'hyperliquid_candles')!;
    expect(out).toMatchObject({
      venue: 'hyperliquid',
      market: 'BTC',
      interval: '1h',
      summary: {
        close: 100000,
        trend: 'up',
        recentHigh: 100020,
        recentLow: 99780,
        atr: 50,
        atrPercent: 0.05,
        stopForLong: 99925,
        stopForShort: 100075,
      },
    });
    expect(out.candles).toHaveLength(60);
    expect((out.candles as { c: number }[]).at(-1)).toMatchObject({
      c: 100000,
    });

    // The chart's other intervals, from the app.
    const { body } = await http()
      .get('/integrations/hyperliquid/candles?market=BTC&interval=4h&count=60')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body).toMatchObject({
      market: 'BTC',
      interval: '4h',
      summary: { trend: 'up', atr: 50 },
    });
    await http()
      .get('/integrations/hyperliquid/candles?market=BTC&interval=2m')
      .auth(me.token, { type: 'bearer' })
      .expect(400);
  });

  it('finds trade ideas in the candles, and starts one from its card on paper, once', async () => {
    const me = await account('hl-ideas');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'i-1',
            name: 'hyperliquid_find_ideas',
            input: { markets: ['BTC'], interval: '1h' },
          },
        ],
      },
      'The dip looks closest.',
    ];
    await c.send(id, '/ideas BTC 1h');
    const [, reply] = await c.settled(id, 2);
    const out = output(reply, 'hyperliquid_find_ideas')!;
    // Rising $10 an hour, ATR 50: a dip to the 20 hour average, or a breakout over the recent high.
    expect(out).toMatchObject({
      venue: 'hyperliquid',
      interval: '1h',
      scanned: [{ market: 'BTC', trend: 'up', price: 100000, ideas: 2 }],
    });
    const ideas = out.ideas as Record<string, unknown>[];
    expect(
      ideas.map((i) => String(i.id)).sort((a, b) => a.localeCompare(b)),
    ).toEqual(['BTC:breakout', 'BTC:dip']);
    expect(ideas.find((i) => i.id === 'BTC:dip')).toMatchObject({
      side: 'long',
      trigger: 'below',
      triggerPrice: '99905',
      stopLoss: '99830',
      takeProfit: '100060',
      sizeUsd: '100',
      leverage: 2,
      expiresInHours: 48,
      rewardRisk: 2,
      score: expect.any(Number),
      scoreParts: { rewardRisk: 50 },
    });

    const pick = {
      messageId: reply.id,
      toolCallId: 'i-1',
      ideaId: 'BTC:dip',
      paper: true,
    };
    const { body } = await http()
      .post('/integrations/hyperliquid/ideas/start')
      .auth(me.token, { type: 'bearer' })
      .send(pick)
      .expect(200);
    expect(body).toMatchObject({
      already: false,
      strategy: {
        market: 'BTC',
        side: 'long',
        trigger: 'below',
        triggerPrice: 99905,
        stopLoss: 99830,
        takeProfit: 100060,
        paper: true,
        status: 'active',
        agentId: me.agentId,
      },
    });
    // A second tap starts nothing more.
    const again = await http()
      .post('/integrations/hyperliquid/ideas/start')
      .auth(me.token, { type: 'bearer' })
      .send(pick)
      .expect(200);
    expect(again.body).toMatchObject({
      already: true,
      strategy: { id: body.strategy.id },
    });
    expect(
      await prisma.perpsStrategy.count({ where: { userId: me.userId } }),
    ).toBe(1);

    // Live from the card: what it needs first (here, nothing: the account has the margin).
    const idea = {
      messageId: pick.messageId,
      toolCallId: pick.toolCallId,
      ideaId: pick.ideaId,
    };
    const plan = await http()
      .post('/integrations/hyperliquid/ideas/live-plan')
      .auth(me.token, { type: 'bearer' })
      .send(idea)
      .expect(200);
    expect(plan.body).toMatchObject({
      wallet: true,
      ready: true,
      marginUsd: 52.5,
    });
    // Short of margin: not ready, and how to cover it.
    withdrawable = '10';
    const short = await http()
      .post('/integrations/hyperliquid/ideas/live-plan')
      .auth(me.token, { type: 'bearer' })
      .send(idea)
      .expect(200);
    expect(short.body).toMatchObject({
      ready: false,
      marginUsd: 52.5,
      freeUsd: 10,
    });
    expect(short.body.deposit ?? short.body.receive).toMatchObject({
      amount: '43',
    });
    withdrawable = '1000';

    // The user's own tap starts it live without the agent's rules (they limit what it does alone).
    const live = await http()
      .post('/integrations/hyperliquid/ideas/start')
      .auth(me.token, { type: 'bearer' })
      .send({ ...pick, paper: false })
      .expect(200);
    expect(live.body).toMatchObject({
      already: false,
      strategy: { paper: false, status: 'active' },
    });
    expect(
      await prisma.perpsStrategy.findUnique({
        where: { id: live.body.strategy.id },
      }),
    ).toMatchObject({ byUser: true });
    await prisma.perpsStrategy.deleteMany({
      where: { id: live.body.strategy.id },
    });

    // An idea not in the reply, or someone else's, isn't found.
    await http()
      .post('/integrations/hyperliquid/ideas/start')
      .auth(me.token, { type: 'bearer' })
      .send({ ...pick, ideaId: 'BTC:moon' })
      .expect(404);
    const other = await account('hl-ideas-other');
    await http()
      .post('/integrations/hyperliquid/ideas/start')
      .auth(other.token, { type: 'bearer' })
      .send(pick)
      .expect(404);

    // With rules set: their markets scanned, only the sides they allow.
    await http()
      .put(`/integrations/hyperliquid/rules/${other.agentId}`)
      .auth(other.token, { type: 'bearer' })
      .send({ ...RULES, sides: 'short' })
      .expect(200);
    const o = chat(other.token, other.orgId, other.agentId);
    const id2 = randomUUID();
    answers = [
      { toolCalls: [{ id: 'i-2', name: 'hyperliquid_find_ideas', input: {} }] },
      'Nothing to short yet.',
    ];
    await o.send(id2, '/ideas');
    const [, scan] = await o.settled(id2, 2);
    const ruled = output(scan, 'hyperliquid_find_ideas')!;
    expect(ruled).toMatchObject({
      interval: '4h',
      scanned: [
        { market: 'BTC', trend: 'up' },
        { market: 'xyz:GOLD', trend: 'up' },
      ],
    });
    // Both rising: no shorts to offer.
    expect(ruled.ideas).toEqual([]);
  });

  it('briefs the best opportunities across the busiest markets, each one started from the card', async () => {
    const me = await account('hl-opportunities');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          { id: 'o-1', name: 'hyperliquid_opportunities', input: {} },
        ],
      },
      'Everything is rising; the BTC dip stands out.',
    ];
    await c.send(id, '/opportunities');
    const [, reply] = await c.settled(id, 2);
    const out = output(reply, 'hyperliquid_opportunities')!;
    const scanned = out.scanned as { market: string; trend: string }[];
    // Every market trades enough, and every one is rising in the fake candles.
    expect(scanned.map((s) => s.market)).toEqual(
      expect.arrayContaining(['BTC', 'ETH', 'xyz:GOLD']),
    );
    expect(out).toMatchObject({
      venue: 'hyperliquid',
      interval: '4h',
      mood: {
        up: scanned.length,
        down: 0,
        lean: 'up',
        btc: { price: 100000, change24hPercent: 0, trend: 'up' },
      },
      // No market moved today or has crowded funding.
      watch: [],
    });
    const ideas = out.ideas as { id: string; market: string; score: number }[];
    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas.length).toBeLessThanOrEqual(3);
    // One per market, best scored first.
    expect(new Set(ideas.map((i) => i.market)).size).toBe(ideas.length);
    expect(ideas.map((i) => i.score)).toEqual(
      ideas.map((i) => i.score).sort((a, b) => b - a),
    );

    const { body } = await http()
      .post('/integrations/hyperliquid/ideas/start')
      .auth(me.token, { type: 'bearer' })
      .send({
        messageId: reply.id,
        toolCallId: 'o-1',
        ideaId: ideas[0].id,
        paper: true,
      })
      .expect(200);
    expect(body).toMatchObject({
      already: false,
      strategy: { market: ideas[0].market, paper: true, status: 'active' },
    });
  });

  it('briefs just the markets named: every setup on them, and their own trends', async () => {
    const me = await account('hl-opportunities-btc');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'o-2',
            name: 'hyperliquid_opportunities',
            input: { markets: ['btc'] },
          },
        ],
      },
      'BTC is rising.',
    ];
    await c.send(id, '/opportunities perps BTC');
    const [, reply] = await c.settled(id, 2);
    const out = output(reply, 'hyperliquid_opportunities')!;
    expect(out.focus).toEqual(['BTC']);
    expect((out.scanned as { market: string }[]).map((s) => s.market)).toEqual([
      'BTC',
    ]);
    const ideas = out.ideas as { market: string }[];
    // Both of BTC's setups, not just its best.
    expect(ideas.length).toBe(2);
    expect(ideas.every((i) => i.market === 'BTC')).toBe(true);
  });

  it('finds a market on any exchange: named without its exchange, or searched across all of them', async () => {
    const me = await account('hl-find');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'f-1',
            name: 'hyperliquid_order_book',
            input: { market: 'gold' },
          },
          { id: 'f-2', name: 'hyperliquid_markets', input: { search: 'gol' } },
          {
            id: 'f-3',
            name: 'hyperliquid_order_book',
            input: { market: 'goldfish' },
          },
          {
            id: 'f-4',
            name: 'hyperliquid_markets',
            input: { search: 'bullion' },
          },
        ],
      },
      'Here.',
    ];
    await c.send(id, 'Gold');
    const [, reply] = await c.settled(id, 2);
    const parts = reply.parts.filter((p) =>
      p.type.startsWith('tool-hyperliquid'),
    );
    expect(parts[0].output).toMatchObject({ market: 'xyz:GOLD' });
    expect(parts[1].output).toMatchObject({
      quotes: [{ market: 'xyz:GOLD' }],
      exchanges: [
        { dex: 'main', name: 'Hyperliquid' },
        { dex: 'xyz', name: 'XYZ' },
      ],
    });
    expect(parts[2].output!.error).toMatch(/Close ones: xyz:GOLD \(XYZ/);
    // Found by what it's known by, with Hyperliquid's details on it.
    expect(parts[3].output).toMatchObject({
      quotes: [
        {
          market: 'xyz:GOLD',
          category: 'commodities',
          knownAs: ['xau', 'bullion'],
        },
      ],
    });
  });

  it('proposes the rules on a form card with what the user said, completed by the user before saving', async () => {
    const me = await account('hl-rules-form');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'r-1',
            name: 'hyperliquid_set_rules',
            input: { markets: ['btc'], sides: 'long', maxPositionUsd: '$50' },
          },
        ],
      },
      'Fill in the rest on the card.',
    ];
    await c.send(id, 'Open a $50 long on BTC at 3x with a stop at 90000');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'hyperliquid_set_rules')!;
    // Only what was given in a valid form ("$50" isn't a plain amount).
    expect(card).toMatchObject({
      status: 'pending',
      input: {
        venue: 'hyperliquid',
        venueName: 'Hyperliquid',
        rules: { markets: ['BTC'], sides: 'long' },
        missing: expect.arrayContaining(['maxPositionUsd', 'dailyLossUsd']),
      },
    });
    expect((card.input as { rules: object }).rules).not.toHaveProperty(
      'maxPositionUsd',
    );
    expect(card.detail).toContain('To fill in on the card:');

    // Saved as filled in, and only once it's complete.
    await c
      .approveWith(id, card.approvalId as string, {
        rules: { markets: ['BTC'], sides: 'long' },
      })
      .expect(400);
    answers = ['Rules set. Now the position.'];
    await c
      .approveWith(id, card.approvalId as string, {
        rules: { ...RULES, markets: ['BTC'], sides: 'long', maxLeverage: 3 },
      })
      .expect(201);
    await c.settled(id, 3);
    const rules = await prisma.perpsRules.findFirstOrThrow({
      where: { userId: me.userId, agentId: me.agentId },
    });
    expect(rules).toMatchObject({
      markets: ['BTC'],
      sides: 'long',
      maxLeverage: 3,
      requireStopLoss: true,
    });
  });

  it('opens the order as the user changed it on the card, within the rules', async () => {
    const me = await account('hl-ticket');
    await http()
      .put(`/integrations/hyperliquid/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send(ASK_RULES)
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'o-1',
            name: 'hyperliquid_open_position',
            input: {
              market: 'BTC',
              side: 'long',
              sizeUsd: '500',
              leverage: 5,
              stopLoss: '98000',
            },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Long BTC');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'hyperliquid_open_position')!;
    expect(
      (card.input as { position: { ticket: unknown } }).position.ticket,
    ).toMatchObject({
      price: 100000,
      szDecimals: 5,
      marginMode: 'isolated',
      order: { side: 'long', sizeUsd: 500, leverage: 5, stopLoss: 98000 },
      limits: { maxLeverage: 5, maxPositionUsd: 1000, requireStopLoss: true },
    });

    // Past the rules on the card: refused, nothing opened.
    const order = { side: 'long', sizeUsd: 300, leverage: 3, stopLoss: 97000 };
    const refused = await c
      .approveWith(id, card.approvalId as string, {
        order: { ...order, leverage: 10 },
      })
      .expect(400);
    expect(refused.body.message).toMatch(/most 5x/);
    await c
      .approveWith(id, card.approvalId as string, {
        order: { ...order, stopLoss: undefined },
      })
      .expect(400);
    expect(exchanged).toHaveLength(0);

    answers = ['Opened.'];
    await c
      .approveWith(id, card.approvalId as string, {
        order: { ...order, takeProfit: 110000 },
      })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'hyperliquid_open_position')).toMatchObject({
      status: 'approved',
      input: {
        size: '0.003',
        position: { leverage: '3x', value: '$300.00', stopLoss: '$97,000' },
      },
      result: { status: 'opened', position: 'long 0.003 BTC' },
    });
    const kinds = exchanged.map((e) => e.action.type);
    expect(kinds.slice(-2)).toEqual(['updateLeverage', 'order']);
    expect(exchanged.at(-2)!.action).toMatchObject({ leverage: 3 });
    expect(exchanged.at(-1)!.action).toMatchObject({
      orders: [
        { b: true, s: '0.003' },
        { t: { trigger: { triggerPx: '110000', tpsl: 'tp' } } },
        { t: { trigger: { triggerPx: '97000', tpsl: 'sl' } } },
      ],
    });
  });

  it('opens at once on autopilot (the default), within the rules, and watches it', async () => {
    const me = await account('hl-autopilot');
    await http()
      .put(`/integrations/hyperliquid/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send(RULES)
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const open = {
      market: 'BTC',
      side: 'long',
      sizeUsd: '500',
      leverage: 5,
      stopLoss: '98000',
    };
    answers = [
      {
        toolCalls: [
          {
            id: 'o-1',
            name: 'hyperliquid_open_position',
            input: { ...open, leverage: 10 },
          },
        ],
      },
      {
        toolCalls: [
          { id: 'o-2', name: 'hyperliquid_open_position', input: open },
        ],
      },
      'Opened.',
    ];
    await c.send(id, 'Long BTC, $500');
    const [, reply] = await c.settled(id, 2);
    const parts = reply.parts.filter(
      (p) => p.type === 'tool-hyperliquid_open_position',
    );
    // The rules still hold on autopilot.
    expect(parts[0].output!.error).toMatch(/over the user's limit of 5x/);
    expect(parts[1].output).toMatchObject({
      autopilot: expect.stringMatching(/Opened on autopilot/),
      status: 'opened',
      position: 'long 0.005 BTC',
      stopLoss: '$98,000',
    });
    expect(
      await prisma.toolApproval.count({ where: { conversationId: id } }),
    ).toBe(0);
    expect(exchanged.map((e) => e.action.type)).toContain('order');
    expect(checks).toHaveLength(1);
    expect(
      await prisma.perpsPosition.findMany({ where: { userId: me.userId } }),
    ).toMatchObject([{ market: 'BTC', side: 'long', status: 'open' }]);
  });

  it('runs a breakout strategy in code: fires at its level within the rules, trails its stop, ends when the position closes', async () => {
    const me = await account('hl-strategy');
    await http()
      .put(`/integrations/hyperliquid/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send(RULES)
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const strategy = {
      market: 'btc',
      side: 'long',
      trigger: 'above',
      triggerPrice: '101000',
      sizeUsd: '500',
      leverage: 5,
      takeProfit: '120000',
      trailPercent: 2,
    };
    answers = [
      {
        toolCalls: [
          {
            id: 's-1',
            name: 'hyperliquid_create_strategy',
            // Already above it: refused.
            input: { ...strategy, triggerPrice: '99000' },
          },
          { id: 's-2', name: 'hyperliquid_create_strategy', input: strategy },
        ],
      },
      'Set.',
    ];
    await c.send(id, '/when BTC above 101000 long 500 5x trail 2% tp 120000');
    const [, reply] = await c.settled(id, 2);
    const parts = reply.parts.filter(
      (p) => p.type === 'tool-hyperliquid_create_strategy',
    );
    expect(parts[0].output!.error).toMatch(
      /BTC is at \$100,000 now, already above the trigger level of \$99,000/,
    );
    expect(parts[1].output).toMatchObject({
      status: 'active',
      strategy: expect.arrayContaining([
        'When BTC rises to $101,000 or above: open a long worth $500.00 at 5x',
        'Trailing stop: 2% behind the best price',
      ]),
    });
    expect(ticks).toHaveLength(1);
    // Nothing placed while it waits.
    expect(exchanged).toHaveLength(0);
    const strategies = app.get(PerpsStrategies);
    expect(await strategies.check(me.userId)).not.toBeNull();
    expect(exchanged).toHaveLength(0);

    // The price breaks out: opened at market, its stop 2% behind the fill.
    PRICES.BTC = '101500';
    expect(await strategies.check(me.userId)).not.toBeNull();
    const order = exchanged.find((e) => e.action.type === 'order')!.action;
    expect(order).toMatchObject({
      grouping: 'normalTpsl',
      orders: [
        { a: 0, b: true, s: '0.00492', t: { limit: { tif: 'Ioc' } } },
        { t: { trigger: { triggerPx: '120000', tpsl: 'tp' } } },
        { t: { trigger: { triggerPx: '99470', tpsl: 'sl' } } },
      ],
    });
    let row = await prisma.perpsStrategy.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(row).toMatchObject({
      status: 'open',
      entryPrice: '101500',
      currentStop: '99470',
    });
    const fired = await c.settled(id, 3);
    expect(fired[2].parts[0].text).toMatch(
      /^⚡ BTC rose to \$101,500, so my strategy fired: I opened a long of 0\.00492 BTC at \$101,500, 5x, stop \$99,470, take profit \$120,000 \(trailing 2%\)\./,
    );

    // Up: the stop follows (never back).
    exchanged.length = 0;
    PRICES.BTC = '110000';
    await strategies.check(me.userId);
    expect(exchanged.at(-1)!.action).toMatchObject({
      grouping: 'positionTpsl',
      orders: [
        {
          b: false,
          r: true,
          t: { trigger: { triggerPx: '107800', tpsl: 'sl' } },
        },
      ],
    });
    row = await prisma.perpsStrategy.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(row).toMatchObject({ peakPrice: '110000', currentStop: '107800' });
    exchanged.length = 0;
    PRICES.BTC = '109000';
    await strategies.check(me.userId);
    expect(exchanged).toHaveLength(0);

    // Stopped out on Hyperliquid: done (the position watcher reports the result).
    positions = [];
    expect(await strategies.check(me.userId)).toBeNull();
    row = await prisma.perpsStrategy.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(row.status).toBe('done');
  });

  it('fills a paper strategy at the mid price, closes it at its take profit, and places nothing', async () => {
    const me = await account('hl-paper');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 's-1',
            name: 'hyperliquid_create_strategy',
            input: {
              market: 'xyz:GOLD',
              side: 'short',
              trigger: 'below',
              triggerPrice: '2600',
              sizeUsd: '520',
              leverage: 3,
              stopLoss: '2700',
              takeProfit: '2400',
              paper: true,
            },
          },
        ],
      },
      'Set, on paper.',
    ];
    // Paper needs no trading rules.
    await c.send(id, 'Practise shorting gold below 2600');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'hyperliquid_create_strategy')).toMatchObject({
      status: 'active',
      strategy: expect.arrayContaining([
        expect.stringMatching(/^Paper: nothing is placed/),
      ]),
    });
    const strategies = app.get(PerpsStrategies);
    PRICES['xyz:GOLD'] = '2600';
    await strategies.check(me.userId);
    PRICES['xyz:GOLD'] = '2390';
    expect(await strategies.check(me.userId)).toBeNull();
    expect(exchanged).toHaveLength(0);
    const row = await prisma.perpsStrategy.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(row).toMatchObject({
      status: 'done',
      paper: true,
      entryPrice: '2600',
      exitPrice: '2390',
      pnlUsd: '42.00',
      note: 'take profit',
    });
    const thread = await c.settled(id, 4);
    expect(thread[2].parts[0].text).toMatch(
      /^📝 Paper: xyz:GOLD fell to \$2,600, so my paper strategy opened a short worth \$520\.00/,
    );
    expect(thread[3].parts[0].text).toBe(
      '📝 Paper: my short on xyz:GOLD closed at $2,390 (take profit). Result: +$42.00 before fees, from $2,600.',
    );
  });

  it('asks once for a strategy when the user chose "ask", and lists and cancels it in the app', async () => {
    const me = await account('hl-strategy-ask');
    await http()
      .put(`/integrations/hyperliquid/rules/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send(ASK_RULES)
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 's-1',
            name: 'hyperliquid_create_strategy',
            input: {
              market: 'BTC',
              side: 'long',
              trigger: 'below',
              triggerPrice: '95000',
              sizeUsd: '500',
              leverage: 5,
              stopLoss: '93000',
            },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Buy the dip at 95k');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'hyperliquid_create_strategy')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Strategy: long BTC below $95,000',
    });
    expect(card.detail).toContain('Stop loss: $93,000');
    expect(
      await prisma.perpsStrategy.count({ where: { userId: me.userId } }),
    ).toBe(0);

    answers = ['Set.'];
    await c.approve(id, card.approvalId as string);
    await c.settled(id, 3);
    const { body } = await http()
      .get('/integrations/hyperliquid/strategies')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body.strategies).toMatchObject([
      {
        market: 'BTC',
        side: 'long',
        trigger: 'below',
        triggerPrice: 95000,
        stopLoss: 93000,
        paper: false,
        status: 'active',
      },
    ]);
    await http()
      .post(
        `/integrations/hyperliquid/strategies/${body.strategies[0].id}/cancel`,
      )
      .auth(me.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body: cancelled }) =>
        expect(cancelled).toMatchObject({
          cancelled: true,
          status: 'cancelled',
        }),
      );
    expect(await app.get(PerpsStrategies).check(me.userId)).toBeNull();
  });

  it("lets the user open a position themselves in the app, with no agent's rules", async () => {
    const me = await account('hl-manual');
    const res = await http()
      .post('/integrations/hyperliquid/positions/open')
      .auth(me.token, { type: 'bearer' })
      .send({
        market: 'BTC',
        side: 'short',
        sizeUsd: '200',
        leverage: 2,
        marginMode: 'cross',
        stopLoss: '104000',
      })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'opened',
      position: 'short 0.002 BTC',
    });
    expect(
      exchanged.find((e) => e.action.type === 'updateLeverage')!.action,
    ).toMatchObject({
      isCross: true,
      leverage: 2,
    });
    // Its own checks still hold.
    await http()
      .post('/integrations/hyperliquid/positions/open')
      .auth(me.token, { type: 'bearer' })
      .send({
        market: 'BTC',
        side: 'long',
        sizeUsd: '5',
        leverage: 2,
        marginMode: 'cross',
      })
      .expect(400);
  });

  it('deposits USDC from the wallet on Base through CCTP once approved, straight to the Hyperliquid account', async () => {
    const me = await account('hl-deposit');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          { id: 'd-1', name: 'hyperliquid_deposit', input: { amount: '0.5' } },
        ],
      },
      {
        toolCalls: [
          { id: 'd-2', name: 'hyperliquid_deposit', input: { amount: '10' } },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Deposit 10 USDC to Hyperliquid');
    const [, reply] = await c.settled(id, 2);
    const parts = reply.parts.filter(
      (p) => p.type === 'tool-hyperliquid_deposit',
    );
    expect(parts[0].output!.error).toMatch(/at least 1 USDC/);
    const card = parts[1].output!;
    // Base by default (it holds enough), Circle's fees asked for Base → HyperEVM.
    expect(irisAsked).toContainEqual([6, 19]);
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Deposit 10 USDC to Hyperliquid from Base',
      input: {
        amount: '10',
        network: 'base',
        checkout: {
          app: 'hyperliquid',
          from: { key: 'base' },
          to: { key: 'hyperliquid' },
          send: { symbol: 'USDC', amount: '10' },
          receive: { symbol: 'USDC', amount: '9.799' },
        },
      },
    });
    answers = ['Sent.'];
    await c.approve(id, card.approvalId as string);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'hyperliquid_deposit')).toMatchObject({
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
    expect(calls).toHaveLength(2);
    expect(calls[0].to.toLowerCase()).toBe(USDC_BASE.toLowerCase());
    expect(
      decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args,
    ).toEqual([TOKEN_MESSENGER_V2, 10_000_000n]);
    expect(calls[1].to.toLowerCase()).toBe(TOKEN_MESSENGER_V2.toLowerCase());
    const forwarder = pad(CCTP_FORWARDER, { size: 32 }).toLowerCase();
    const burn = decodeFunctionData({
      abi: DEPOSIT_FOR_BURN_WITH_HOOK,
      data: calls[1].data,
    }).args;
    expect([
      burn[0],
      burn[1],
      burn[2].toLowerCase(),
      burn[3].toLowerCase(),
      burn[4].toLowerCase(),
      burn[5],
      burn[6],
      burn[7].toLowerCase(),
    ]).toEqual([
      10_000_000n,
      19,
      forwarder,
      USDC_BASE.toLowerCase(),
      forwarder,
      // 1 bp of 10 USDC, and the forwarder's 0.25 at most.
      251_000n,
      1000,
      forwardHook(ADDRESS).toLowerCase(),
    ]);
  });

  it('withdraws to the wallet on Base through CCTP, signed by the wallet', async () => {
    const me = await account('hl-withdraw');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          { id: 'w-1', name: 'hyperliquid_withdraw', input: { amount: '25' } },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Withdraw 25 USDC to my wallet');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'hyperliquid_withdraw')!;
    expect(irisAsked).toContainEqual([19, 6]);
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Withdraw 25 USDC from Hyperliquid to Base',
      input: {
        network: 'base',
        checkout: {
          to: { key: 'base' },
          receive: { symbol: 'USDC', amount: '24.8' },
        },
      },
    });
    answers = ['Done.'];
    await c.approve(id, card.approvalId as string);
    await c.settled(id, 3);
    const action = exchanged.find(
      (e) => e.action.type === 'sendToEvmWithData',
    )!.action;
    expect(action).toMatchObject({
      token: 'USDC',
      amount: '25',
      sourceDex: '',
      destinationRecipient: ADDRESS,
      addressEncoding: 'hex',
      destinationChainId: 6,
      data: '0x',
    });
  });
});
