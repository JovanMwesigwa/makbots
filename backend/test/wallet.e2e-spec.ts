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
import { PrismaService } from '../src/prisma/prisma.service.js';

interface Part {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}
interface Message {
  role: string;
  parts: Part[];
  metadata: { status: string };
}
interface PrivyCall {
  method: string;
  url: URL;
  body: Record<string, unknown> | undefined;
  headers: Headers;
}

const ENV_KEYS = [
  'PRIVY_APP_ID',
  'PRIVY_APP_SECRET',
  'PRIVY_NETWORK',
  'APP_URL',
];
const ADDRESS = '0x1111111111111111111111111111111111111111';
const FRIEND = '0x2222222222222222222222222222222222222222';
const USDC_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

// The user's wallet for agents: connecting it (made at Privy, or found again),
// what's in it, and paying from it once the user approves. Privy is faked at
// fetch; the reply runs in-process.
// Paused with the Privy wallet (WalletModule isn't in AppModule): Altana is the wallet for now.
describe.skip('Wallet (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  const realFetch = globalThis.fetch;
  let privy: PrivyCall[] = [];
  /** The wallets Privy has, by external id. */
  let wallets: Record<string, { id: string; address: string }> = {};
  const env = { ...process.env };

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
        privy.push({ method, url, body, headers: new Headers(init?.headers) });

        if (url.pathname === '/v1/policies' && method === 'POST')
          return Response.json({ id: 'policy-1', ...body });
        if (url.pathname === '/v1/wallets' && method === 'GET') {
          const found = wallets[url.searchParams.get('external_id') ?? ''];
          return Response.json({
            data: found ? [{ ...found, chain_type: 'ethereum' }] : [],
            next_cursor: null,
          });
        }
        if (url.pathname === '/v1/wallets' && method === 'POST') {
          const wallet = { id: 'wallet-1', address: ADDRESS };
          wallets[body!.external_id as string] = wallet;
          return Response.json({ ...wallet, chain_type: 'ethereum' });
        }
        if (url.pathname === '/v1/wallets/wallet-1/balance')
          return Response.json({
            balances: [
              {
                chain: 'base_sepolia',
                asset: 'eth',
                raw_value: '2000000000000000',
                raw_value_decimals: 18,
                display_values: { eth: '0.002' },
              },
              {
                chain: 'base_sepolia',
                asset: 'usdc',
                raw_value: '12500000',
                raw_value_decimals: 6,
                display_values: { usdc: '12.5' },
              },
            ],
          });
        if (url.pathname === '/v1/wallets/wallet-1/rpc')
          return Response.json({
            method: 'eth_sendTransaction',
            data: { hash: '0xabc', caip2: 'eip155:84532' },
          });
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
      data: { tools: ['wallet'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    return { token, orgId, agentId, userId: user.id };
  }

  const start = (token: string, returnTo?: string) =>
    http()
      .post('/integrations/wallet/start')
      .auth(token, { type: 'bearer' })
      .send(returnTo ? { returnTo } : {});

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      base,
      /** Sends once no run is going, as the chat's composer does. */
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
    m.parts.find((p) => p.type === `tool-${tool}`)?.output;

  beforeAll(async () => {
    process.env.PRIVY_APP_ID = 'privy-app';
    process.env.PRIVY_APP_SECRET = 'privy-secret';
    delete process.env.PRIVY_NETWORK;
    process.env.APP_URL = 'http://app.test';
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
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async () => undefined,
        publishRun: async () => undefined,
        token: async () => ({}),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    privy = [];
    wallets = {};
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
    for (const key of ENV_KEYS)
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
  });

  it('makes the wallet on connecting, sending only on the test network, and finds it again', async () => {
    const me = await account('connect');
    const { body } = await start(me.token, '/agents/x').expect(200);
    expect(body.url).toBe('http://app.test/agents/x?connected=wallet');

    const policy = privy.find((c) => c.url.pathname === '/v1/policies')!;
    expect(policy.body).toMatchObject({
      chain_type: 'ethereum',
      rules: [
        {
          method: 'eth_sendTransaction',
          action: 'ALLOW',
          conditions: [{ field: 'chain_id', operator: 'eq', value: '84532' }],
        },
      ],
    });
    const made = privy.find(
      (c) => c.url.pathname === '/v1/wallets' && c.method === 'POST',
    )!;
    expect(made.body).toMatchObject({
      chain_type: 'ethereum',
      external_id: `user-${me.userId}`,
      policy_ids: ['policy-1'],
    });
    expect(made.headers.get('privy-idempotency-key')).toBe(
      `wallet-${me.userId}`,
    );

    const listed = await http()
      .get('/integrations')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({
        provider: 'privy',
        accountEmail: ADDRESS,
        network: 'Base Sepolia (test network)',
      }),
    ]);

    // Disconnected and connected again: the same wallet, not a new one.
    await http()
      .delete('/integrations/privy')
      .auth(me.token, { type: 'bearer' })
      .expect(204);
    privy = [];
    await start(me.token).expect(200);
    expect(privy.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /v1/wallets',
    ]);
    const again = await http()
      .get('/integrations')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(again.body[0]).toMatchObject({ accountEmail: ADDRESS });
  });

  it('shows the balance, and sends USDC once the user approves it', async () => {
    const me = await account('send');
    await start(me.token).expect(200);
    await http()
      .put(`/integrations/wallet/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['send'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'bal-1', name: 'wallet_get_balance', input: {} }] },
      {
        toolCalls: [
          {
            id: 'send-1',
            name: 'wallet_send',
            input: { asset: 'USDC', amount: '50', to: FRIEND },
          },
        ],
      },
      {
        toolCalls: [
          {
            id: 'send-2',
            name: 'wallet_send',
            input: { asset: 'USDC', amount: '5', to: FRIEND },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Send my friend 5 USDC');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'wallet_get_balance')).toMatchObject({
      address: ADDRESS,
      network: 'Base Sepolia (test network)',
      balances: { ETH: '0.002', USDC: '12.5' },
      testFunds: expect.stringContaining('faucet'),
    });
    // More than it has: told, nothing asked.
    const parts = reply.parts.filter((p) => p.type === 'tool-wallet_send');
    expect(parts[0].output).toEqual({
      error: 'The wallet has only 12.5 USDC on Base Sepolia (test network).',
    });
    const card = parts[1].output!;
    expect(card).toMatchObject({
      status: 'pending',
      action: 'wallet_send',
      title: 'Send 5 USDC',
    });
    expect(privy.some((c) => c.url.pathname.endsWith('/rpc'))).toBe(false);

    answers = ['Sent.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    const sent = thread[1].parts.filter((p) => p.type === 'tool-wallet_send');
    expect(sent[1].output).toMatchObject({
      status: 'approved',
      result: {
        sent: {
          asset: 'USDC',
          amount: '5',
          to: FRIEND,
          link: 'https://sepolia.basescan.org/tx/0xabc',
        },
      },
    });
    const rpc = privy.filter((c) => c.url.pathname.endsWith('/rpc'));
    expect(rpc).toHaveLength(1);
    expect(rpc[0].body).toMatchObject({
      method: 'eth_sendTransaction',
      caip2: 'eip155:84532',
      params: {
        transaction: {
          to: USDC_SEPOLIA,
          chain_id: 84532,
          data: `0xa9059cbb${FRIEND.slice(2).padStart(64, '0')}${(5_000_000).toString(16).padStart(64, '0')}`,
        },
      },
    });
  });

  it("isn't offered without Privy's keys", async () => {
    const me = await account('unset');
    delete process.env.PRIVY_APP_ID;
    try {
      await start(me.token).expect(503);
    } finally {
      process.env.PRIVY_APP_ID = 'privy-app';
    }
  });
});
