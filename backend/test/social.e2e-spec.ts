import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AgentModels } from '../src/ai/agent-models.service.js';
import { AppModule } from '../src/app.module.js';
import { SecretsService } from '../src/common/secrets/secrets.service.js';
import {
  ChatQueue,
  type ReplyRequest,
} from '../src/conversations/chat-queue.js';
import { ChatRealtime } from '../src/conversations/chat-realtime.js';
import {
  ReplyRunner,
  type ReplySteps,
} from '../src/conversations/reply-runner.js';
import { SlackChatService } from '../src/integrations/slack/slack-chat.service.js';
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
interface Call {
  url: URL;
  body: Record<string, unknown>;
  token?: string;
}

const ENV_KEYS = [
  'LINEAR_CLIENT_ID',
  'LINEAR_CLIENT_SECRET',
  'LINEAR_REDIRECT_URI',
  'APP_URL',
];

// Slack and Linear for agents: connecting each through the makbots app
// there, Linear's issues read and changed as the user, Slack posts once
// approved, and talking to an agent from Slack. Both are faked at fetch;
// replies run in-process.
describe('Slack and Linear (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let secrets: SecretsService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  const realFetch = globalThis.fetch;
  let linear: Call[] = [];
  let slack: Call[] = [];
  const env = { ...process.env };

  const http = () => request(app.getHttpServer());
  const auth = { type: 'bearer' } as const;

  function fakeApis() {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        const raw = init?.body;
        const body = (
          raw instanceof URLSearchParams
            ? Object.fromEntries(raw)
            : typeof raw === 'string'
              ? JSON.parse(raw)
              : {}
        ) as Record<string, unknown>;
        const token = new Headers(init?.headers)
          .get('authorization')
          ?.replace('Bearer ', '');
        if (url.hostname === 'api.linear.app') {
          linear.push({ url, body, token });
          return linearAnswer(url, body);
        }
        if (url.hostname === 'slack.com') {
          slack.push({ url, body, token });
          return slackAnswer(url, body, token);
        }
        return realFetch(input, init);
      });
  }

  function linearAnswer(url: URL, body: Record<string, unknown>) {
    if (url.pathname === '/oauth/token')
      return Response.json({
        access_token: 'lin-access',
        refresh_token: 'lin-refresh',
        expires_in: 86399,
        scope: 'read,write',
      });
    if (url.pathname === '/oauth/revoke')
      return new Response(null, { status: 200 });
    const query = body.query as string;
    const data = (d: unknown) => Response.json({ data: d });
    if (query.includes('organization'))
      return data({
        viewer: { name: 'Ada', email: 'ada@acme.test' },
        organization: { name: 'Acme' },
      });
    if (query.includes('teams('))
      return data({
        teams: { nodes: [{ id: 'team-1', key: 'ENG', name: 'Engineering' }] },
      });
    if (query.includes('states'))
      return data({
        team: {
          states: {
            nodes: [
              { id: 'st-todo', name: 'Todo' },
              { id: 'st-prog', name: 'In Progress' },
            ],
          },
        },
      });
    if (query.includes('viewer { id }'))
      return data({ viewer: { id: 'u-me' } });
    const issue = {
      identifier: 'ENG-7',
      title: 'Bridge times out',
      url: 'https://linear.app/acme/issue/ENG-7',
      priorityLabel: 'High',
      updatedAt: '2026-12-08T10:00:00.000Z',
      state: { name: 'In Progress', type: 'started' },
      assignee: { name: 'Ada' },
      team: { key: 'ENG' },
      project: null,
    };
    if (query.includes('issueCreate'))
      return data({ issueCreate: { success: true, issue } });
    if (query.includes('searchIssues'))
      return data({ searchIssues: { nodes: [issue] } });
    return Response.json(
      { errors: [{ message: 'Unexpected query' }] },
      { status: 400 },
    );
  }

  function slackAnswer(
    url: URL,
    body: Record<string, unknown>,
    token?: string,
  ) {
    const ok = (d: object) => Response.json({ ok: true, ...d });
    switch (url.pathname) {
      case '/api/auth.test':
        return token === 'xoxb-1-good-bot-key-0000000000'
          ? ok({
              team_id: 'T0001',
              team: 'Acme HQ',
              user_id: 'UBOT001',
              user: 'pom',
              bot_id: 'B0001',
            })
          : Response.json({ ok: false, error: 'invalid_auth' });
      // An app without users:read: connecting doesn't need it.
      case '/api/bots.info':
        return Response.json({
          ok: false,
          error: 'missing_scope',
          needed: 'users:read',
        });
      case '/api/apps.connections.open':
        return token === 'xapp-1-A0001-1234567890-abcdef0123456789'
          ? ok({ url: 'wss://wss.slack.test/link' })
          : Response.json({ ok: false, error: 'invalid_auth' });
      case '/api/users.info':
        return ok({ user: { name: 'ada', profile: { display_name: 'Ada' } } });
      case '/api/conversations.list':
        return ok({
          channels: [
            {
              id: 'C0000ENG',
              name: 'eng',
              is_private: false,
              is_member: true,
              num_members: 12,
            },
          ],
        });
      case '/api/chat.postMessage':
        return ok({ ts: '1765000000.000100', channel: body.channel });
      case '/api/chat.getPermalink':
        return ok({ permalink: 'https://acme.slack.com/archives/C0000ENG/p1' });
      default:
        return Response.json({ ok: false, error: 'unknown_method' });
    }
  }

  async function account(label: string, tools: string[]) {
    const email = `${label}-${randomUUID()}@test.local`;
    emails.push(email);
    const { body } = await http()
      .post('/auth/register')
      .send({ email, password: 'password123' })
      .expect(201);
    const token = body.accessToken as string;
    const orgs = await http().get('/organisations').auth(token, auth);
    const orgId = orgs.body[0].id as string;
    const agents = await http()
      .get(`/organisations/${orgId}/agents`)
      .auth(token, auth);
    const agentId = agents.body[0].id as string;
    await prisma.agent.update({ where: { id: agentId }, data: { tools } });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    return { token, orgId, agentId, userId: user.id };
  }

  /** Signs in at the provider and comes back, as the browser would. */
  async function connect(me: { token: string }, provider: 'linear') {
    const start = await http()
      .post(`/integrations/${provider}/start`)
      .auth(me.token, auth)
      .send({ returnTo: '/apps' })
      .expect(200);
    const signIn = new URL(start.body.url as string);
    const back = await http()
      .get(`/integrations/${provider}/callback`)
      .query({ code: 'code-1', state: signIn.searchParams.get('state') })
      .expect(302);
    expect(back.headers.location).toBe(
      `http://app.test/apps?connected=${provider}`,
    );
    return signIn;
  }

  async function grant(
    me: { token: string; agentId: string },
    integration: string,
    permissions: string[],
  ) {
    await http()
      .put(`/integrations/${integration}/grants/${me.agentId}`)
      .auth(me.token, auth)
      .send({ permissions })
      .expect(200);
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      send: (id: string, text: string) =>
        http()
          .post(`${base}/${id}/messages`)
          .auth(token, auth)
          .send({ text, timeZone: 'Europe/Berlin' })
          .expect(202),
      decide: (id: string, approvalId: string, body: object) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, auth)
          .send(body)
          .expect(201),
      settled: async (id: string, n: number) => {
        for (let i = 0; i < 200; i++) {
          const res = await http().get(`${base}/${id}`).auth(token, auth);
          const messages = (res.body.messages ?? []) as Message[];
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

  /** The user's own Slack app, connected by its keys, answered by their agent. */
  function connectSlack(
    me: { token: string; orgId: string; agentId: string },
    keys: { botToken?: string; appToken?: string } = {},
  ) {
    return http()
      .put(`/organisations/${me.orgId}/slack`)
      .auth(me.token, auth)
      .send({
        agentId: me.agentId,
        botToken: 'xoxb-1-good-bot-key-0000000000',
        appToken: 'xapp-1-A0001-1234567890-abcdef0123456789',
        timeZone: 'Europe/Berlin',
        ...keys,
      });
  }

  async function until(check: () => boolean | Promise<boolean>) {
    for (let i = 0; i < 200; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Never happened');
  }

  beforeAll(async () => {
    process.env.LINEAR_CLIENT_ID = 'lin-client';
    process.env.LINEAR_CLIENT_SECRET = 'lin-secret';
    delete process.env.LINEAR_REDIRECT_URI;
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
        replyStarted: () => undefined,
        token: async () => ({}),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    secrets = app.get(SecretsService);
  });

  beforeEach(() => {
    linear = [];
    slack = [];
    fakeApis();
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

  it('connects Linear, then finds and creates issues as the user', async () => {
    const me = await account('linear', ['linear']);
    const signIn = await connect(me, 'linear');
    expect(signIn.origin + signIn.pathname).toBe(
      'https://linear.app/oauth/authorize',
    );
    expect(signIn.searchParams.get('scope')).toBe('read,write');
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'linear' },
    });
    expect(row.accountEmail).toBe('ada@acme.test');
    expect(secrets.decrypt(row.encryptedRefreshToken!)).toBe('lin-refresh');

    // Seeing only: creating asks for access instead.
    await grant(me, 'linear', ['read']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const create = {
      id: 'create',
      name: 'linear_create_issue',
      input: {
        team: 'eng',
        title: ' Bridge times out ',
        status: 'in progress',
        assignee: 'me',
        priority: 'high',
      },
    };
    answers = [
      {
        toolCalls: [
          {
            id: 'find',
            name: 'linear_search_issues',
            input: { query: 'bridge' },
          },
          create,
        ],
      },
      'Asked.',
    ];
    await c.send(id, 'Any bridge issues? File one if not.');
    const [, first] = await c.settled(id, 2);
    expect(output(first, 'linear_search_issues')).toEqual({
      issues: [
        expect.objectContaining({
          id: 'ENG-7',
          status: 'In Progress',
          url: 'https://linear.app/acme/issue/ENG-7',
        }),
      ],
    });
    expect(output(first, 'linear_create_issue')).toMatchObject({
      status: 'pending',
      action: 'request_access',
    });
    expect(
      linear.some((c) => String(c.body.query).includes('issueCreate')),
    ).toBe(false);
    await c.decide(
      id,
      output(first, 'linear_create_issue')!.approvalId as string,
      {
        approved: false,
      },
    );
    await Promise.allSettled(runs.splice(0));

    await grant(me, 'linear', ['read', 'write']);
    const id2 = randomUUID();
    answers = [{ toolCalls: [create] }, 'Filed ENG-7.'];
    await c.send(id2, 'File it.');
    const [, reply] = await c.settled(id2, 2);
    expect(output(reply, 'linear_create_issue')).toEqual({
      created: expect.objectContaining({ id: 'ENG-7', priority: 'High' }),
    });
    const mutation = linear.find((c) =>
      String(c.body.query).includes('issueCreate'),
    );
    expect(mutation?.token).toBe('lin-access');
    expect(mutation?.body.variables).toEqual({
      input: {
        teamId: 'team-1',
        title: 'Bridge times out',
        priority: 2,
        stateId: 'st-prog',
        assigneeId: 'u-me',
      },
    });

    await http()
      .delete('/integrations/linear')
      .auth(me.token, auth)
      .expect(204);
    expect(linear.at(-1)?.url.pathname).toBe('/oauth/revoke');
  });

  it('connects Slack and posts in a channel once the user approves', async () => {
    const me = await account('slackpost', ['slack']);
    // Keys Slack refuses, or that aren't keys: said plainly.
    const bad = await connectSlack(me, {
      botToken: 'xoxb-1-not-this-workspace-key',
    }).expect(400);
    expect(bad.body.message).toContain('bot key');
    const badSocket = await connectSlack(me, {
      appToken: 'xapp-1-revoked-connection-key-0000',
    }).expect(400);
    expect(badSocket.body.message).toContain('connection key');
    await connectSlack(me, { appToken: 'nope' }).expect(400);
    const connected = await connectSlack(me).expect(200);
    expect(connected.body).toMatchObject({
      workspace: 'Acme HQ',
      botName: 'pom',
      paired: false,
      pairCode: expect.stringMatching(/^[A-Z2-9]{8}$/),
      openLink: 'https://slack.com/app_redirect?app=A0001&team=T0001',
    });
    expect(JSON.stringify(connected.body)).not.toContain('xox');
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'slack' },
    });
    expect(row).toMatchObject({
      accountEmail: 'Acme HQ',
      externalId: 'T0001',
      encryptedRefreshToken: null,
      accessTokenExpiresAt: null,
    });

    await grant(me, 'slack', ['read', 'send']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'post',
            name: 'slack_send_message',
            input: { channel: '#eng', text: '**Deploy** is done' },
          },
          {
            id: 'nowhere',
            name: 'slack_send_message',
            input: { channel: '#nope', text: 'Hi' },
          },
        ],
      },
      'Asked.',
      'Posted.',
    ];
    await c.send(id, 'Tell #eng the deploy is done.');
    const [, asked] = await c.settled(id, 2);
    const pending = asked.parts.filter(
      (p) => p.type === 'tool-slack_send_message',
    );
    expect(pending[0].output).toMatchObject({
      status: 'pending',
      title: 'Post in Slack',
      detail: '#eng: **Deploy** is done',
    });
    expect(pending[1].output).toEqual({
      error: expect.stringContaining('no channel #nope'),
    });
    expect(slack.some((c) => c.url.pathname === '/api/chat.postMessage')).toBe(
      false,
    );

    await c.decide(id, pending[0].output!.approvalId as string, {
      approved: true,
    });
    await until(() =>
      slack.some((c) => c.url.pathname === '/api/chat.postMessage'),
    );
    const posted = slack.find(
      (c) => c.url.pathname === '/api/chat.postMessage',
    );
    expect(posted?.token).toBe('xoxb-1-good-bot-key-0000000000');
    expect(posted?.body).toMatchObject({
      channel: 'C0000ENG',
      text: '*Deploy* is done',
    });
  });

  it("talks to the agent from Slack once paired: only from the user's own account", async () => {
    const me = await account('slackchat', ['slack']);
    const { body } = await connectSlack(me).expect(200);
    const code = body.pairCode as string;
    const conversationId = body.conversationId as string;
    const row = await prisma.slackChat.findUniqueOrThrow({
      where: { userId: me.userId },
    });
    expect(row.encryptedAppToken).not.toContain('xapp');
    const sockets = app.get(SlackChatService);
    const dm = (user: string, text: string) =>
      sockets.handle(row.id, {
        type: 'message',
        channel_type: 'im',
        channel: 'D0000ADA',
        user,
        text,
        ts: '1765000000.000200',
      });
    const lastPost = () =>
      slack.filter((c) => c.url.pathname === '/api/chat.postMessage').at(-1)
        ?.body;

    // Not paired yet: only the code pairs it.
    await dm('UADA001', 'hello');
    expect(lastPost()?.text).toContain('private agent');
    await dm('UADA001', `here it is: ${code.toLowerCase()}`);
    expect(lastPost()?.text).toContain("You're paired");
    const paired = await http()
      .get(`/organisations/${me.orgId}/slack`)
      .auth(me.token, auth)
      .expect(200);
    expect(paired.body).toMatchObject({
      paired: true,
      pairedName: 'Ada',
      pairCode: null,
    });

    // Someone else, even with the old code: not passed on.
    await dm('UBOB002', code);
    expect(lastPost()?.text).toContain('only its owner');

    // The paired account: to the agent, and the reply back here.
    slack = [];
    answers = ['**All good.** Nothing waiting.'];
    await dm('UADA001', 'Anything for me?');
    await until(() =>
      slack.some((c) => c.url.pathname === '/api/chat.postMessage'),
    );
    await Promise.allSettled(runs.splice(0));
    expect(lastPost()).toMatchObject({
      channel: 'D0000ADA',
      text: '*All good.* Nothing waiting.',
    });
    const messages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
    });
    expect(messages[0].metadata).toMatchObject({ via: 'slack' });

    // An @mention in a channel: answered in its thread.
    slack = [];
    answers = ['On it.'];
    await sockets.handle(row.id, {
      type: 'app_mention',
      channel: 'C0000ENG',
      user: 'UADA001',
      text: '<@UBOT001> status?',
      ts: '1765000000.000300',
    });
    await until(() =>
      slack.some((c) => c.url.pathname === '/api/chat.postMessage'),
    );
    await Promise.allSettled(runs.splice(0));
    expect(lastPost()).toMatchObject({
      channel: 'C0000ENG',
      thread_ts: '1765000000.000300',
      text: 'On it.',
    });

    // Disconnecting forgets the keys; nothing is revoked in their Slack.
    await http()
      .delete(`/organisations/${me.orgId}/slack`)
      .auth(me.token, auth)
      .expect(204);
    expect(await prisma.slackChat.count({ where: { userId: me.userId } })).toBe(
      0,
    );
    expect(
      await prisma.connection.count({
        where: { userId: me.userId, provider: 'slack' },
      }),
    ).toBe(0);
    expect(slack.some((c) => c.url.pathname === '/api/auth.revoke')).toBe(
      false,
    );
  });
});
