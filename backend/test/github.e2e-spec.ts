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
interface GitHubCall {
  method: string;
  url: URL;
  body: unknown;
  token?: string;
}

const ENV_KEYS = [
  'GITHUB_CLIENT_ID',
  'GITHUB_CLIENT_SECRET',
  'GITHUB_APP_SLUG',
  'GITHUB_REDIRECT_URI',
  'APP_URL',
];

// GitHub for agents: connecting through the makbots GitHub App (sign in,
// then choosing repositories), and reading repositories as a reply is
// written. GitHub is faked at fetch; the reply runs in-process.
describe('GitHub (e2e)', () => {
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
  let github: GitHubCall[] = [];
  /** How many installations the signed-in user has (0: hasn't chosen repositories). */
  let installations = 1;
  /** Whether the installation shows its repositories (none chosen, or no permissions). */
  let visible = true;
  const env = { ...process.env };

  const http = () => request(app.getHttpServer());

  function fakeGitHub() {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        if (url.hostname !== 'github.com' && url.hostname !== 'api.github.com')
          return realFetch(input, init);
        const method = init?.method ?? 'GET';
        const raw = init?.body;
        const body =
          raw instanceof URLSearchParams
            ? Object.fromEntries(raw)
            : typeof raw === 'string'
              ? (JSON.parse(raw) as unknown)
              : undefined;
        const token = new Headers(init?.headers)
          .get('authorization')
          ?.replace('Bearer ', '');
        github.push({ method, url, body, token });

        if (url.pathname === '/login/oauth/access_token') {
          const form = body as Record<string, string>;
          if (form.refresh_token === 'revoked')
            return Response.json({ error: 'bad_refresh_token' });
          if (form.code === 'bad-code')
            return Response.json({ error: 'bad_verification_code' });
          const n = form.grant_type === 'refresh_token' ? 2 : 1;
          return Response.json({
            access_token: `gh-access-${n}`,
            refresh_token: `gh-refresh-${n}`,
            expires_in: 28800,
          });
        }
        if (url.pathname.startsWith('/applications/'))
          return new Response(null, { status: 204 });
        if (url.pathname === '/user') return Response.json({ login: 'octo' });
        if (url.pathname === '/user/installations')
          return Response.json({
            total_count: installations,
            installations: installations ? [{ id: 7 }] : [],
          });
        if (url.pathname === '/user/installations/7/repositories')
          return Response.json({
            repositories: visible
              ? [
                  {
                    full_name: 'acme/old',
                    private: false,
                    description: null,
                    default_branch: 'main',
                    language: 'Go',
                    pushed_at: '2026-01-01T00:00:00Z',
                    archived: true,
                    node_id: 'hidden',
                  },
                  {
                    full_name: 'acme/api',
                    private: true,
                    description: 'The API',
                    default_branch: 'main',
                    language: 'TypeScript',
                    pushed_at: '2026-12-02T00:00:00Z',
                    archived: false,
                    node_id: 'hidden',
                  },
                ]
              : [],
          });
        if (url.pathname === '/repos/acme/api/contents/src/app.ts')
          return Response.json({
            type: 'file',
            path: 'src/app.ts',
            size: 18,
            encoding: 'base64',
            content: Buffer.from('export const a = 1;').toString('base64'),
            sha: 'hidden',
          });
        if (url.pathname === '/repos/acme/api/pulls/42')
          return Response.json({
            number: 42,
            title: 'Add login',
            state: 'open',
            draft: false,
            merged_at: null,
            body: 'Adds login.',
            user: { login: 'ana' },
            head: { ref: 'login' },
            base: { ref: 'main' },
            additions: 10,
            deletions: 2,
            changed_files: 1,
            created_at: '2026-12-01T00:00:00Z',
          });
        if (url.pathname === '/repos/acme/api/pulls/42/files')
          return Response.json([
            {
              filename: 'src/login.ts',
              status: 'added',
              additions: 10,
              deletions: 2,
              patch: `@@ +1 @@\n${'+x\n'.repeat(5000)}`,
            },
          ]);
        if (url.pathname === '/repos/acme/api/pulls/42/reviews')
          return Response.json([
            { user: { login: 'bo' }, state: 'APPROVED' },
            { user: { login: 'cy' }, state: 'COMMENTED' },
          ]);
        return Response.json({ message: 'Not Found' }, { status: 404 });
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
      data: { tools: ['github'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    return { token, orgId, agentId, userId: user.id };
  }

  /** A stored GitHub connection, as connecting leaves it, and the agent's access to it. */
  async function connect(
    me: { userId: string; token: string; agentId: string },
    permissions: string[],
    expiresAt = new Date(Date.now() + 3e6),
    refreshToken = 'gh-refresh-1',
  ) {
    await prisma.connection.create({
      data: {
        userId: me.userId,
        provider: 'github',
        accountEmail: '@octo',
        scopes: [],
        encryptedRefreshToken: secrets.encrypt(refreshToken),
        encryptedAccessToken: secrets.encrypt('gh-access-1'),
        accessTokenExpiresAt: expiresAt,
      },
    });
    await http()
      .put(`/integrations/github/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions })
      .expect(200);
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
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
    process.env.GITHUB_CLIENT_ID = 'Iv1.client';
    process.env.GITHUB_CLIENT_SECRET = 'client-secret';
    process.env.GITHUB_APP_SLUG = 'makbots-test';
    delete process.env.GITHUB_REDIRECT_URI;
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
    github = [];
    installations = 1;
    visible = true;
    fakeGitHub();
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

  it('connects through the GitHub App, choosing repositories first when there are none', async () => {
    const me = await account('connect');
    const auth = { type: 'bearer' } as const;
    await http().post('/integrations/github/start').expect(401);
    const start = await http()
      .post('/integrations/github/start')
      .auth(me.token, auth)
      .send({ returnTo: '/agents/x' })
      .expect(200);
    const signIn = new URL(start.body.url as string);
    expect(signIn.origin + signIn.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(signIn.searchParams.get('client_id')).toBe('Iv1.client');
    const state = signIn.searchParams.get('state')!;

    const cancelled = await http()
      .get('/integrations/github/callback')
      .query({ error: 'access_denied', state })
      .expect(302);
    expect(
      new URL(cancelled.headers.location).searchParams.get('connect_error'),
    ).toBe('You cancelled connecting GitHub.');

    // No repositories chosen yet: on to GitHub's install page, then back.
    installations = 0;
    const back = await http()
      .get('/integrations/github/callback')
      .query({ code: 'code-1', state })
      .expect(302);
    const install = new URL(back.headers.location);
    expect(install.origin + install.pathname).toBe(
      'https://github.com/apps/makbots-test/installations/new',
    );
    const installed = await http()
      .get('/integrations/github/installed')
      .query({
        installation_id: '7',
        setup_action: 'install',
        state: install.searchParams.get('state'),
      })
      .expect(302);
    expect(installed.headers.location).toBe(
      'http://app.test/agents/x?connected=github',
    );

    const list = await http()
      .get('/integrations')
      .auth(me.token, auth)
      .expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({
        provider: 'github',
        accountEmail: '@octo',
        manageUrl: 'https://github.com/apps/makbots-test/installations/new',
      }),
    ]);
    expect(JSON.stringify(list.body)).not.toContain('gh-');
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(secrets.decrypt(row.encryptedRefreshToken!)).toBe('gh-refresh-1');
    expect(row.accessTokenExpiresAt!.getTime()).toBeGreaterThan(
      Date.now() + 7 * 3600e3,
    );

    // Already installed: straight back.
    installations = 1;
    const again = await http()
      .get('/integrations/github/callback')
      .query({ code: 'code-2', state })
      .expect(302);
    expect(again.headers.location).toBe(
      'http://app.test/agents/x?connected=github',
    );

    await http()
      .delete('/integrations/github')
      .auth(me.token, auth)
      .expect(204);
    const revoke = github.find((c) => c.method === 'DELETE');
    expect(revoke?.url.pathname).toBe('/applications/Iv1.client/token');
    expect(revoke?.body).toEqual({ access_token: 'gh-access-1' });
  });

  it('reads repositories, files and pull requests, trimmed, refreshing an expired token', async () => {
    const me = await account('reader');
    await connect(me, ['code', 'issues'], new Date(Date.now() - 1000));
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          { id: 'repos', name: 'github_list_repos', input: {} },
          {
            id: 'file',
            name: 'github_read_file',
            input: { repo: 'https://github.com/acme/api', path: '/src/app.ts' },
          },
          {
            id: 'pr',
            name: 'github_read_pull_request',
            input: { repo: 'acme/api', number: 42 },
          },
          {
            id: 'missing',
            name: 'github_read_file',
            input: { repo: 'acme/secret', path: 'x' },
          },
          {
            id: 'bad',
            name: 'github_read_issue',
            input: { repo: 'not a repo', number: 1 },
          },
        ],
      },
      'Done.',
    ];
    await c.send(id, 'What changed in the login PR?');
    const [, reply] = await c.settled(id, 2);

    expect(output(reply, 'github_list_repos')).toEqual({
      repositories: [
        expect.objectContaining({ repo: 'acme/api', private: true }),
        expect.objectContaining({ repo: 'acme/old', archived: true }),
      ],
    });
    expect(JSON.stringify(reply.parts)).not.toContain('hidden');
    expect(
      reply.parts.filter((p) => p.type === 'tool-github_read_file')[0]?.output,
    ).toEqual({ path: 'src/app.ts', size: 18, text: 'export const a = 1;' });
    const pr = output(reply, 'github_read_pull_request') as {
      branch: string;
      reviews: unknown[];
      files: { diff: string }[];
    };
    expect(pr.branch).toBe('login → main');
    expect(pr.reviews).toEqual([{ by: 'bo', state: 'approved' }]);
    expect(pr.files[0].diff.length).toBeLessThan(3_100);
    expect(pr.files[0].diff).toContain('(cut:');
    expect(
      reply.parts.filter((p) => p.type === 'tool-github_read_file')[1]?.output,
    ).toEqual({ error: expect.stringContaining('Not found') });
    expect(output(reply, 'github_read_issue')).toEqual({
      error: expect.stringContaining('owner/name'),
    });

    // The token was refreshed once, and the new one used and kept.
    const refreshes = github.filter(
      (c) => c.url.pathname === '/login/oauth/access_token',
    );
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0].body).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'gh-refresh-1',
    });
    expect(
      github
        .filter((c) => c.url.hostname === 'api.github.com')
        .every((c) => c.token === 'gh-access-2'),
    ).toBe(true);
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(secrets.decrypt(row.encryptedRefreshToken!)).toBe('gh-refresh-2');
  });

  it('asks for access to Actions it was not given', async () => {
    const me = await account('noactions');
    await connect(me, ['code']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          { id: 'runs', name: 'github_list_runs', input: { repo: 'acme/api' } },
        ],
      },
      'Asked.',
    ];
    await c.send(id, 'Is the build green?');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'github_list_runs')).toMatchObject({
      status: 'pending',
      action: 'request_access',
      title: expect.stringMatching(/access to GitHub$/),
      detail: expect.stringMatching(/^See Actions runs\n/),
    });
    expect(github.some((c) => c.url.pathname.includes('/actions/'))).toBe(
      false,
    );
    // Turned down: the reply finishes.
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${output(reply, 'github_list_runs')!.approvalId as string}`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ approved: false })
      .expect(201);
  });

  it('asks the user to choose repositories when it sees none, then carries on', async () => {
    const me = await account('choose');
    await connect(me, ['code']);
    visible = false;
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const list = {
      toolCalls: [{ id: 'repos-1', name: 'github_list_repos', input: {} }],
    };
    answers = [
      list,
      // Asked again while it waits: no second card.
      { toolCalls: [{ id: 'repos-2', name: 'github_list_repos', input: {} }] },
      "I've asked you to choose repositories.",
    ];
    await c.send(id, 'Which repos?');
    const [, asked] = await c.settled(id, 2);
    const card = output(asked, 'github_list_repos')!;
    expect(card).toMatchObject({
      status: 'pending',
      action: 'github_choose_repos',
      title: 'Choose GitHub repositories',
    });
    const again = asked.parts.filter(
      (p) => p.type === 'tool-github_list_repos',
    )[1] as { output?: unknown } | undefined;
    expect(again?.output).toMatchObject({ alreadyAsked: true });
    // The chat waits on the card: no new message cuts across it.
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/messages`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ text: 'Try again?' })
      .expect(409);

    // The card's button: GitHub's page, coming back to the chat.
    const choose = await http()
      .post('/integrations/github/repositories')
      .auth(me.token, { type: 'bearer' })
      .send({ returnTo: '/agents/x' })
      .expect(200);
    const page = new URL(choose.body.url as string);
    expect(page.pathname).toBe('/apps/makbots-test/installations/new');
    const back = await http()
      .get('/integrations/github/installed')
      .query({ state: page.searchParams.get('state') })
      .expect(302);
    expect(back.headers.location).toBe(
      'http://app.test/agents/x?connected=github',
    );

    // Chosen: back in the chat, which approves it; the agent gets the list.
    visible = true;
    answers = ['You have acme/api and acme/old.'];
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${card.approvalId as string}`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'github_list_repos')).toMatchObject({
      status: 'approved',
      result: {
        repositories: [{ repo: 'acme/api' }, { repo: 'acme/old' }],
      },
    });
  });

  it('forgets a connection GitHub revoked', async () => {
    const me = await account('revoked');
    await connect(me, ['code'], new Date(Date.now() - 1000), 'revoked');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'repos', name: 'github_list_repos', input: {} }] },
      'Not connected.',
    ];
    await c.send(id, 'Which repos?');
    const [, reply] = await c.settled(id, 2);
    // Asked to connect it again, there in the chat.
    expect(output(reply, 'github_list_repos')).toMatchObject({
      action: 'request_connect',
      status: 'pending',
      input: { integration: 'github', permissions: ['code'] },
    });
    answers = ['Okay.'];
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${output(reply, 'github_list_repos')!.approvalId as string}`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ approved: false })
      .expect(201);
    await c.settled(id, 3);
    expect(
      await prisma.connection.count({ where: { userId: me.userId } }),
    ).toBe(0);
  });

  it("doesn't offer GitHub when this server has no GitHub App", async () => {
    const findGithub: FakeAnswer = {
      toolCalls: [
        { id: 'find-1', name: 'find_integrations', input: { query: 'github' } },
      ],
    };
    const me = await account('unset');
    const slug = process.env.GITHUB_APP_SLUG;
    delete process.env.GITHUB_APP_SLUG;
    try {
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [findGithub, 'No GitHub.'];
      await c.send(id, 'Which repos?');
      const [, reply] = await c.settled(id, 2);
      expect(output(reply, 'find_integrations')).toMatchObject({
        found: [],
      });
      await http()
        .post('/integrations/github/start')
        .auth(me.token, { type: 'bearer' })
        .expect(503);
    } finally {
      process.env.GITHUB_APP_SLUG = slug;
    }
    // Set up: it's offered.
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [findGithub, 'Connect GitHub.'];
    await c.send(id, 'Which repos?');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'find_integrations')).toMatchObject({
      found: [{ integration: 'github', status: 'not_connected' }],
    });
  });
});
