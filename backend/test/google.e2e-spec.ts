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
import { eventIdFor } from '../src/integrations/google-calendar/google-calendar.actions.js';
import { GoogleCalendar } from '../src/integrations/google-calendar/google-calendar.client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ApprovalsService } from '../src/tools/approvals.service.js';

interface Part {
  type: string;
  text?: string;
  output?: { approvalId?: string; status?: string; [k: string]: unknown };
}
interface Message {
  id: string;
  role: string;
  parts: Part[];
  metadata: {
    status: string;
    agentId?: string;
    handoff?: {
      of: string;
      fromAgentId: string;
      task: string;
      details: string[];
    };
  };
}
interface GoogleCall {
  method: string;
  url: URL;
  body: unknown;
  token?: string;
}

const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const STANDUP = {
  id: 'standup1',
  summary: 'Standup',
  start: { dateTime: '2026-12-04T09:00:00+01:00' },
  end: { dateTime: '2026-12-04T09:15:00+01:00' },
  attendees: [
    { email: 'me@example.com', self: true, responseStatus: 'accepted' },
    { email: 'ana@example.com', responseStatus: 'needsAction' },
  ],
  htmlLink: 'https://calendar.google.com/event?eid=1',
};

// Google Calendar for agents: connecting Google (consent screen and back),
// looking at the calendar as a reply is written, and changes that wait for
// the user's approval. Google's APIs are faked at fetch; the background run's
// steps run in-process (Inngest in production).
describe('Google: Calendar and Gmail (e2e)', () => {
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
  let google: GoogleCall[] = [];
  /** Answers to event creates, for the retry case. */
  let createStatus = 200;
  /** What Google's consent screen grants (the user can untick a box). */
  let grantedScopes = [CALENDAR_SCOPE];
  const env = { ...process.env };

  const http = () => request(app.getHttpServer());

  /** Google's token, revoke and Calendar endpoints, recording each call. */
  function fakeGoogle() {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        if (!url.hostname.endsWith('googleapis.com'))
          return realFetch(input, init);
        const method = init?.method ?? 'GET';
        const raw = init?.body;
        const body =
          raw instanceof URLSearchParams
            ? Object.fromEntries(raw)
            : typeof raw === 'string'
              ? (JSON.parse(raw) as unknown)
              : undefined;
        const headers = new Headers(init?.headers);
        const token = headers.get('authorization')?.replace('Bearer ', '');
        google.push({ method, url, body, token });

        if (url.hostname === 'oauth2.googleapis.com') {
          if (url.pathname === '/revoke') return Response.json({});
          const form = body as Record<string, string>;
          if (form.code === 'bad-code')
            return Response.json({ error: 'invalid_grant' }, { status: 400 });
          const idToken = [
            'e30',
            Buffer.from(JSON.stringify({ email: 'me@example.com' })).toString(
              'base64url',
            ),
            'sig',
          ].join('.');
          return Response.json(
            form.grant_type === 'authorization_code'
              ? {
                  access_token: 'access-1',
                  refresh_token: 'refresh-1',
                  expires_in: 3599,
                  scope: `openid ${grantedScopes.join(' ')} https://www.googleapis.com/auth/userinfo.email`,
                  id_token: idToken,
                }
              : { access_token: 'access-2', expires_in: 3599, scope: '' },
          );
        }

        if (url.hostname === 'gmail.googleapis.com')
          return url.pathname === '/gmail/v1/users/me/messages/send'
            ? Response.json({ id: 'msg-1', threadId: 'thread-1' })
            : Response.json(
                { error: { message: 'Not Found' } },
                { status: 404 },
              );

        const path = url.pathname.replace('/calendar/v3', '');
        if (path === '/freeBusy') {
          // Guests: Priya's calendar is visible, anyone else's isn't.
          const others = (
            (body as { items?: { id: string }[] }).items ?? []
          ).filter((i) => i.id !== 'primary');
          return Response.json({
            calendars: {
              primary: {
                busy: [
                  { start: STANDUP.start.dateTime, end: STANDUP.end.dateTime },
                ],
              },
              ...Object.fromEntries(
                others.map(({ id }) => [
                  id,
                  id === 'priya@example.com'
                    ? {
                        busy: [
                          {
                            start: '2026-12-08T10:00:00Z',
                            end: '2026-12-08T11:00:00Z',
                          },
                        ],
                      }
                    : { errors: [{ domain: 'global', reason: 'notFound' }] },
                ]),
              ),
            },
          });
        }
        if (path === '/calendars/primary/events' && method === 'GET')
          return Response.json({ timeZone: 'Europe/Berlin', items: [STANDUP] });
        if (path === '/calendars/primary/events' && method === 'POST') {
          if (createStatus === 409)
            return Response.json(
              {
                error: { message: 'The requested identifier already exists.' },
              },
              { status: 409 },
            );
          return Response.json({ ...(body as object), status: 'confirmed' });
        }
        const id = decodeURIComponent(path.split('/').at(-1)!);
        const known =
          id === STANDUP.id
            ? STANDUP
            : id.length === 32
              ? { ...STANDUP, id, summary: 'Created earlier' }
              : null;
        if (!known)
          return Response.json(
            { error: { message: 'Not Found' } },
            { status: 404 },
          );
        if (method === 'DELETE') return new Response(null, { status: 204 });
        if (method === 'PATCH')
          return Response.json({ ...known, ...(body as object) });
        return Response.json(known);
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
      data: { tools: ['google_calendar'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    return { token, orgId, agentId, userId: user.id };
  }

  /** Gives an agent permissions on the user's calendar, as the Apps page does. */
  const grant = (
    token: string,
    agentId: string,
    permissions: unknown,
    status = 200,
    integration = 'google_calendar',
  ) =>
    http()
      .put(`/integrations/${integration}/grants/${agentId}`)
      .auth(token, { type: 'bearer' })
      .send({ permissions })
      .expect(status);

  /** A stored Google connection, as connecting leaves it, and the agent's access to it. */
  async function connect(
    me: { userId: string; token: string; agentId: string },
    permissions: string[],
    expiresAt = new Date(Date.now() + 3e6),
    scopes = [CALENDAR_SCOPE],
  ) {
    const { userId } = me;
    await prisma.connection.create({
      data: {
        userId,
        provider: 'google',
        accountEmail: 'me@example.com',
        scopes,
        encryptedRefreshToken: secrets.encrypt('refresh-1'),
        encryptedAccessToken: secrets.encrypt('access-1'),
        accessTokenExpiresAt: expiresAt,
      },
    });
    if (permissions.length) await grant(me.token, me.agentId, permissions);
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    const get = async (id: string) =>
      (
        await http()
          .get(`${base}/${id}`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.messages as Message[];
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
          const messages = await get(id);
          if (
            messages.length >= n &&
            messages.every((m) => m.metadata.status !== 'streaming')
          )
            return messages;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('The thread never settled');
      },
      decide: (id: string, approvalId: string, body: object) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send(body)
          .expect(201),
    };
  }

  /** The agent's row in the sidebar. */
  async function activity(me: {
    token: string;
    orgId: string;
    agentId: string;
  }) {
    const { body } = await http()
      .get(`/organisations/${me.orgId}/activity`)
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    return (body as { agentId: string }[]).find(
      (a) => a.agentId === me.agentId,
    );
  }

  const text = (m: Message) =>
    m.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('');
  const toolPart = (m: Message, type: string) =>
    m.parts.find((p) => p.type === type);
  const calendarCalls = (method: string) =>
    google.filter(
      (c) => c.url.pathname.startsWith('/calendar/') && c.method === method,
    );

  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = 'client-id.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    process.env.APP_URL = 'http://app.test';
    // Only Google here: what agents are offered to connect is checked exactly.
    delete process.env.GITHUB_CLIENT_ID;
    delete process.env.PRIVY_APP_ID;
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
    google = [];
    createStatus = 200;
    grantedScopes = [CALENDAR_SCOPE];
    fakeGoogle();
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
    for (const key of [
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'GITHUB_CLIENT_ID',
      'PRIVY_APP_ID',
      'APP_URL',
    ])
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
  });

  it('connects Google through the consent screen, and disconnects', async () => {
    const me = await account('connect');
    const auth = { type: 'bearer' } as const;
    await http().post('/integrations/google/start').expect(401);
    const start = await http()
      .post('/integrations/google/start')
      .auth(me.token, auth)
      .expect(200);
    const consent = new URL(start.body.url as string);
    expect(consent.origin).toBe('https://accounts.google.com');
    expect(consent.searchParams.get('client_id')).toBe(
      process.env.GOOGLE_CLIENT_ID,
    );
    expect(consent.searchParams.get('scope')).toContain(CALENDAR_SCOPE);
    expect(consent.searchParams.get('access_type')).toBe('offline');
    const state = consent.searchParams.get('state')!;

    // A forged state, a cancelled consent: back to the app with why.
    const forged = await http()
      .get('/integrations/google/callback')
      .query({ code: 'code-1', state: `${state}x` })
      .expect(302);
    expect(forged.headers.location).toMatch(
      /^http:\/\/app\.test\/apps\?connect_error=/,
    );
    const cancelled = await http()
      .get('/integrations/google/callback')
      .query({ error: 'access_denied', state })
      .expect(302);
    expect(
      new URL(cancelled.headers.location).searchParams.get('connect_error'),
    ).toBe('You cancelled connecting Google.');

    const back = await http()
      .get('/integrations/google/callback')
      .query({ code: 'code-1', state })
      .expect(302);
    expect(back.headers.location).toBe(
      'http://app.test/apps?connected=google_calendar',
    );
    const list = await http()
      .get('/integrations')
      .auth(me.token, auth)
      .expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({
        provider: 'google',
        accountEmail: 'me@example.com',
      }),
    ]);
    expect(JSON.stringify(list.body)).not.toContain('refresh-1');
    // Encrypted at rest.
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(row.encryptedRefreshToken).not.toContain('refresh-1');
    expect(secrets.decrypt(row.encryptedRefreshToken!)).toBe('refresh-1');

    await http()
      .delete('/integrations/google')
      .auth(me.token, auth)
      .expect(204);
    expect(
      google.find((c) => c.url.pathname === '/revoke')?.body,
    ).toMatchObject({ token: 'refresh-1' });
    await http()
      .get('/integrations')
      .auth(me.token, auth)
      .expect(200)
      .expect([]);
    await http()
      .delete('/integrations/myspace')
      .auth(me.token, auth)
      .expect(400);
  });

  it("doesn't offer calendar tools until Google is connected", async () => {
    const me = await account('unconnected');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = ["Your calendar isn't connected."];
    await c.send(id, "What's on tomorrow?");
    await c.settled(id, 2);
    // No calendar functions: it can only ask the user to connect it.
    expect(model.lastCall?.tools).toEqual([
      'find_integrations',
      'find_best_swap',
      'remember',
      'schedule_create',
      'schedule_list',
      'schedule_pause',
      'schedule_resume',
      'schedule_delete',
      'playbook_catalog',
      'playbook_start',
      'playbook_offer',
      'playbook_create',
      'playbook_update',
      'playbook_list',
      'playbook_pause',
      'playbook_resume',
      'request_connect',
      'hand_off',
    ]);
    expect(model.lastCall?.instructions).toContain(
      "If a request needs an app the user hasn't connected, call request_connect",
    );
  });

  it('reads the calendar as it writes, refreshing an expired token', async () => {
    const me = await account('reader');
    await connect(me, ['view'], new Date(Date.now() - 1000));
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'list-1',
            name: 'calendar_list_events',
            input: {
              from: '2026-12-04T00:00:00+01:00',
              to: '2026-12-05T00:00:00+01:00',
            },
          },
        ],
      },
      (call) => {
        const out = call.toolResults[0]?.output as {
          events: { title: string }[];
        };
        return `You have ${out.events.map((e) => e.title).join(', ')}.`;
      },
    ];
    await c.send(id, "What's on Friday?");
    const [, reply] = await c.settled(id, 2);

    expect(text(reply)).toBe('You have Standup.');
    // Only "view": it sees every calendar function, but the others only ask for access.
    expect(model.calls.at(-2)!.tools.sort()).toEqual([
      'calendar_busy_times',
      'calendar_create_event',
      'calendar_delete_event',
      'calendar_list_events',
      'calendar_offer_times',
      'calendar_update_event',
      'find_best_swap',
      'find_integrations',
      'hand_off',
      'playbook_catalog',
      'playbook_create',
      'playbook_list',
      'playbook_offer',
      'playbook_pause',
      'playbook_resume',
      'playbook_start',
      'playbook_update',
      'remember',
      'request_access',
      'request_connect',
      'schedule_create',
      'schedule_delete',
      'schedule_list',
      'schedule_pause',
      'schedule_resume',
    ]);
    expect(toolPart(reply, 'tool-calendar_list_events')?.output).toMatchObject({
      timeZone: 'Europe/Berlin',
      events: [
        {
          id: 'standup1',
          title: 'Standup',
          attendees: [{ email: 'ana@example.com', response: 'needsAction' }],
        },
      ],
    });
    // The expired token was refreshed first, and the new one used and kept.
    expect(google[0].body).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    });
    expect(calendarCalls('GET')[0].token).toBe('access-2');
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId },
    });
    expect(secrets.decrypt(row.encryptedAccessToken!)).toBe('access-2');
  });

  it('tells the model what was wrong with its times', async () => {
    const me = await account('times');
    await connect(me, ['view']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'bad-1',
            name: 'calendar_busy_times',
            input: { from: 'tomorrow', to: '2026-12-05T00:00:00Z' },
          },
        ],
      },
      'Let me fix that.',
    ];
    await c.send(id, 'Am I free tomorrow?');
    const [, reply] = await c.settled(id, 2);
    expect(toolPart(reply, 'tool-calendar_busy_times')?.output).toMatchObject({
      error: expect.stringMatching(/isn't a time I can use/),
    });
    expect(calendarCalls('POST')).toHaveLength(0);
  });

  it('creates an event only once approved, exactly once', async () => {
    const me = await account('creator');
    await connect(me, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'create-1',
            name: 'calendar_create_event',
            input: {
              title: 'Call with Ana',
              start: '2026-12-04T15:00:00+01:00',
              end: '2026-12-04T15:30:00+01:00',
              attendees: ['ana@example.com'],
            },
          },
        ],
      },
      "I've asked to add it.",
      (call) =>
        call.lastUserMessage?.includes('was approved and done')
          ? 'Added, and Ana is invited.'
          : 'Unexpected.',
    ];
    await c.send(id, 'Book a call with Ana on Friday at 3pm');
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_create_event')!.output!;
    expect(pending).toMatchObject({
      status: 'pending',
      title: 'Add to your calendar',
      detail:
        'Call with Ana · Fri 4 Dec, 15:00–15:30\nInvites emailed to: ana@example.com',
    });
    expect(calendarCalls('POST')).toHaveLength(0);
    // The sidebar: the agent needs the user.
    expect(await activity(me)).toMatchObject({
      status: 'needs-you',
      detail: 'Add to your calendar',
      conversationId: id,
    });

    await c.decide(id, pending.approvalId!, { approved: true });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('Added, and Ana is invited.');
    // Done, with a reply the user hasn't seen, until they've seen it.
    expect(await activity(me)).toMatchObject({
      status: 'done',
      detail: 'Added, and Ana is invited.',
      unread: 1,
    });
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/read`,
      )
      .auth(me.token, { type: 'bearer' })
      .expect(204);
    expect(await activity(me)).toMatchObject({ status: 'done', unread: 0 });
    const posts = calendarCalls('POST');
    expect(posts).toHaveLength(1);
    expect(posts[0].url.searchParams.get('sendUpdates')).toBe('all');
    expect(posts[0].body).toMatchObject({
      id: eventIdFor(pending.approvalId!),
      summary: 'Call with Ana',
      start: { dateTime: '2026-12-04T15:00:00+01:00' },
      attendees: [{ email: 'ana@example.com' }],
    });
    expect(
      toolPart(thread[1], 'tool-calendar_create_event')?.output,
    ).toMatchObject({
      status: 'approved',
      result: { created: { title: 'Call with Ana' } },
    });

    // Run again (a retried step): Google already has that id, so it's found, not duplicated.
    createStatus = 409;
    const again = await app
      .get(GoogleCalendar)
      .createEvent(me.userId, eventIdFor(pending.approvalId!), {
        title: 'Call with Ana',
        start: '2026-12-04T15:00:00+01:00',
        end: '2026-12-04T15:30:00+01:00',
      });
    expect(again.id).toBe(eventIdFor(pending.approvalId!));
  });

  it('acts without asking when the user always allows it, except for access', async () => {
    const me = await account('always-allow');
    await connect(me, ['create']);
    const approvals = `/organisations/${me.orgId}/agents/${me.agentId}/approvals`;
    expect(
      (
        await http()
          .get(approvals)
          .auth(me.token, { type: 'bearer' })
          .expect(200)
      ).body,
    ).toEqual({ mode: 'ASK' });
    await http()
      .put(approvals)
      .auth(me.token, { type: 'bearer' })
      .send({ mode: 'SOMETIMES' })
      .expect(400);
    await http()
      .put(approvals)
      .auth(me.token, { type: 'bearer' })
      .send({ mode: 'ALWAYS_ALLOW' })
      .expect(200, { mode: 'ALWAYS_ALLOW' });

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    let instructions = '';
    let told = '';
    answers = [
      (call) => {
        instructions = call.instructions ?? '';
        return {
          toolCalls: [
            {
              id: 'create-1',
              name: 'calendar_create_event',
              input: {
                title: 'Call with Ana',
                start: '2026-12-04T15:00:00+01:00',
                end: '2026-12-04T15:30:00+01:00',
              },
            },
          ],
        };
      },
      (call) => {
        told = JSON.stringify(call.options.prompt);
        return 'Added the call with Ana.';
      },
    ];
    await c.send(id, 'Add a call with Ana on Friday at 3pm');
    // Done in the same reply: nothing to approve, no follow-up.
    const thread = await c.settled(id, 2);
    expect(thread).toHaveLength(2);
    expect(instructions).toContain('The user lets you act without asking');
    expect(
      toolPart(thread[1], 'tool-calendar_create_event')?.output,
    ).toMatchObject({
      status: 'approved',
      auto: true,
      result: { created: { title: 'Call with Ana' } },
    });
    expect(told).toContain('"approved"');
    expect(calendarCalls('POST')).toHaveLength(1);
    expect(text(thread[1])).toBe('Added the call with Ana.');
    expect(await activity(me)).toMatchObject({ status: 'done' });

    // Access to more of the calendar still asks.
    answers = [
      {
        toolCalls: [
          {
            id: 'list-1',
            name: 'calendar_list_events',
            input: {
              from: '2026-12-04T00:00:00+01:00',
              to: '2026-12-05T00:00:00+01:00',
            },
          },
        ],
      },
      "I've asked for access.",
    ];
    await c.send(id, "What's on Friday?");
    const [, , , asked] = await c.settled(id, 4);
    const pending = toolPart(asked, 'tool-calendar_list_events')!.output!;
    expect(pending).toMatchObject({
      action: 'request_access',
      status: 'pending',
    });
    expect(pending.auto).toBeUndefined();
    await c.decide(id, pending.approvalId!, { approved: false });
    await c.settled(id, 4);
  });

  it('lets the user always allow the agent right from the approval', async () => {
    const me = await account('allow-from-card');
    await connect(me, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'create-1',
            name: 'calendar_create_event',
            input: {
              title: 'Engineering call',
              start: '2026-12-03T17:00:00+01:00',
              end: '2026-12-03T18:00:00+01:00',
            },
          },
        ],
      },
      "I've asked to add it.",
      'Added.',
    ];
    await c.send(id, 'Add the engineering call at 5pm');
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_create_event')!.output!;
    expect(pending).toMatchObject({ status: 'pending', routine: true });
    // Turning down while "always allowing" makes no sense.
    const url = `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${pending.approvalId}`;
    await http()
      .post(url)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: false, alwaysAllow: true })
      .expect(400);
    await c.decide(id, pending.approvalId!, {
      approved: true,
      alwaysAllow: true,
    });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('Added.');
    expect(
      toolPart(thread[1], 'tool-calendar_create_event')?.output?.routine,
    ).toBeUndefined();
    const { body } = await http()
      .get(`/organisations/${me.orgId}/agents/${me.agentId}/approvals`)
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(body).toEqual({ mode: 'ALWAYS_ALLOW' });

    // Access can't be always allowed.
    answers = [
      {
        toolCalls: [
          {
            id: 'list-1',
            name: 'calendar_list_events',
            input: {
              from: '2026-12-04T00:00:00+01:00',
              to: '2026-12-05T00:00:00+01:00',
            },
          },
        ],
      },
      "I've asked for access.",
    ];
    await c.send(id, "What's on Friday?");
    const [, , , , access] = await c.settled(id, 5);
    const asking = toolPart(access, 'tool-calendar_list_events')!.output!;
    expect(asking.routine).toBeUndefined();
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${asking.approvalId}`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true, alwaysAllow: true })
      .expect(400);
    await c.decide(id, asking.approvalId!, { approved: false });
    await c.settled(id, 5);
  });

  it("doesn't ask for the same access twice while the first request waits", async () => {
    const me = await account('asked-once');
    await connect(me, []);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const list = (n: number) => ({
      toolCalls: [
        {
          id: `list-${n}`,
          name: 'calendar_list_events',
          input: {
            from: '2026-12-04T00:00:00+01:00',
            to: '2026-12-05T00:00:00+01:00',
          },
        },
      ],
    });
    let told = '';
    answers = [
      list(1),
      list(2),
      (call) => {
        told = JSON.stringify(call.options.prompt);
        return "It's waiting for you above.";
      },
    ];
    await c.send(id, "What's on Friday?");
    const [, asked] = await c.settled(id, 2);
    const calls = asked.parts.filter(
      (p) => p.type === 'tool-calendar_list_events',
    );
    expect(calls[0].output).toMatchObject({
      action: 'request_access',
      status: 'pending',
    });
    expect(calls[1].output).toMatchObject({
      alreadyAsked: true,
      approvalId: null,
    });
    expect(told).toContain("Don't ask again");
    expect(
      await prisma.toolApproval.count({ where: { conversationId: id } }),
    ).toBe(1);
    await c.decide(id, calls[0].output!.approvalId!, { approved: false });
    await c.settled(id, 2);
  });

  it('does what was approved while the reply was still being written', async () => {
    const me = await account('approved-early');
    await connect(me, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'create-1',
            name: 'calendar_create_event',
            input: {
              title: 'Engineering call',
              start: '2026-12-03T19:00:00+01:00',
              end: '2026-12-03T20:00:00+01:00',
            },
          },
        ],
      },
      // The card is up: the user approves before the reply is finished.
      async () => {
        const row = await prisma.toolApproval.findFirstOrThrow({
          where: { conversationId: id },
        });
        await c.decide(id, row.id, { approved: true });
        return "I've asked to add it.";
      },
      (call) =>
        call.lastUserMessage?.includes('was approved and done')
          ? 'Added.'
          : 'Unexpected.',
    ];
    await c.send(id, 'Add the engineering call at 7pm');
    const thread = await c.settled(id, 3);
    expect(calendarCalls('POST')).toHaveLength(1);
    expect(
      toolPart(thread[1], 'tool-calendar_create_event')?.output,
    ).toMatchObject({ status: 'approved', result: { created: {} } });
    expect(text(thread[2])).toBe('Added.');
  });

  it('hands over to a teammate with access, without asking, when always allowed', async () => {
    const me = await account('auto-handoff');
    await connect(me, []);
    const mate = await teammate(me);
    await grant(me.token, mate.id, ['view']);
    await http()
      .put(`/organisations/${me.orgId}/agents/${me.agentId}/approvals`)
      .auth(me.token, { type: 'bearer' })
      .send({ mode: 'ALWAYS_ALLOW' })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'list-1',
            name: 'calendar_list_events',
            input: {
              from: '2026-12-04T00:00:00+01:00',
              to: '2026-12-05T00:00:00+01:00',
            },
          },
        ],
      },
      // It tries again: turned away, nothing more is handed over.
      {
        toolCalls: [
          {
            id: 'list-2',
            name: 'calendar_list_events',
            input: {
              from: '2026-12-04T00:00:00+01:00',
              to: '2026-12-05T00:00:00+01:00',
            },
          },
        ],
      },
      (call) => {
        stopped = JSON.stringify(call.options.prompt).includes(
          "Don't call any more tools",
        );
        // A model copying the old teammate mark: dropped when saved.
        return `[Written by your teammate ${mate.name}:] ${mate.name} is taking over.`;
      },
      (call) =>
        call.tools.includes('calendar_list_events')
          ? 'You have Standup.'
          : 'Unexpected.',
    ];
    let stopped = false;
    await c.send(id, "What's on Friday?");
    const thread = await c.settled(id, 3);
    expect(stopped).toBe(true);
    expect(text(thread[1])).toBe(`${mate.name} is taking over.`);
    expect(
      toolPart(thread[1], 'tool-calendar_list_events')?.output,
    ).toMatchObject({ status: 'approved' });
    expect(
      thread[1].parts.filter((p) => p.type === 'tool-calendar_list_events')[1]
        ?.output,
    ).toMatchObject({ handedOver: true });
    expect(
      await prisma.toolApproval.count({ where: { conversationId: id } }),
    ).toBe(1);
    expect(
      toolPart(thread[1], 'tool-calendar_list_events')?.output,
    ).toMatchObject({
      status: 'approved',
      auto: true,
      result: { handedOff: { agentId: mate.id } },
    });
    expect(thread[2].metadata).toMatchObject({
      agentId: mate.id,
      handoff: { of: thread[1].id, fromAgentId: me.agentId },
    });
    expect(text(thread[2])).toBe('You have Standup.');
    // Nobody was given access.
    const grants = await http()
      .get('/integrations/grants')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(
      (grants.body as { agentId: string }[]).map((g) => g.agentId),
    ).toEqual([mate.id]);
  });

  it('offers times to pick from, and adds the one picked', async () => {
    const me = await account('offer');
    await connect(me, ['view', 'create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    let note = '';
    answers = [
      {
        toolCalls: [
          {
            id: 'offer-1',
            name: 'calendar_offer_times',
            input: {
              title: 'Roadmap sync',
              attendees: ['priya@example.com', 'sam@example.com'],
              slots: [
                {
                  start: '2026-12-08T09:00:00+01:00',
                  end: '2026-12-08T09:30:00+01:00',
                  note: 'Before her 11:00',
                },
                {
                  start: '2026-12-09T14:30:00+01:00',
                  end: '2026-12-09T15:00:00+01:00',
                },
              ],
            },
          },
        ],
      },
      'Pick a time that suits you.',
      (call) => {
        note = call.lastUserMessage ?? '';
        return 'Booked.';
      },
    ];
    await c.send(id, 'Find 30 minutes with Priya next week');
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_offer_times')!.output!;
    expect(pending).toMatchObject({
      action: 'calendar_offer_times',
      status: 'pending',
      title: 'Pick a time for “Roadmap sync”',
      detail:
        'Tue 8 Dec, 09:00–09:30 (Before her 11:00)\nWed 9 Dec, 14:30–15:00\nInvites emailed to: priya@example.com, sam@example.com',
      input: {
        slots: [
          { id: '1', note: 'Before her 11:00' },
          { id: '2', start: '2026-12-09T14:30:00+01:00' },
        ],
        // It may see the calendar: the busy times around, and Priya's (Sam's isn't visible).
        busy: {
          you: [{ start: STANDUP.start.dateTime }],
          them: {
            'priya@example.com': [{ start: '2026-12-08T10:00:00Z' }],
            'sam@example.com': null,
          },
        },
      },
    });
    expect(
      calendarCalls('POST').filter((c) => c.url.pathname.endsWith('/events')),
    ).toHaveLength(0);

    // Not one of the times offered.
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${pending.approvalId}`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true, choice: '7' })
      .expect(400);

    await c.decide(id, pending.approvalId!, { approved: true, choice: '2' });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('Booked.');
    const created = calendarCalls('POST').filter((c) =>
      c.url.pathname.endsWith('/events'),
    );
    expect(created).toHaveLength(1);
    expect(created[0].body).toMatchObject({
      summary: 'Roadmap sync',
      start: { dateTime: '2026-12-09T14:30:00+01:00' },
      attendees: [{ email: 'priya@example.com' }, { email: 'sam@example.com' }],
    });
    expect(
      toolPart(thread[1], 'tool-calendar_offer_times')?.output,
    ).toMatchObject({
      status: 'approved',
      detail: expect.stringContaining('Roadmap sync · Wed 9 Dec, 14:30–15:00'),
      input: { chosen: '2' },
      result: { chosen: '2' },
    });
    // The agent hears which time.
    expect(note).toContain('Wed 9 Dec, 14:30–15:00');
  });

  it("doesn't show busy times to an agent that may only add events", async () => {
    const me = await account('offer-blind');
    await connect(me, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'offer-1',
            name: 'calendar_offer_times',
            input: {
              title: 'Focus',
              slots: [
                {
                  start: '2026-12-08T09:00:00+01:00',
                  end: '2026-12-08T10:00:00+01:00',
                },
              ],
            },
          },
        ],
      },
      'Pick one.',
      'Fine.',
    ];
    await c.send(id, 'Block an hour');
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_offer_times')!.output!;
    expect(pending.input).toMatchObject({ busy: null });
    expect(google.some((c) => c.url.pathname.endsWith('/freeBusy'))).toBe(
      false,
    );
    await c.decide(id, pending.approvalId!, { approved: false });
    await c.settled(id, 3);
  });

  it('asks before changing or deleting, naming the event', async () => {
    const me = await account('editor');
    await connect(me, ['update', 'delete']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'move-1',
            name: 'calendar_update_event',
            input: {
              eventId: 'standup1',
              start: '2026-12-04T10:00:00+01:00',
              end: '2026-12-04T10:15:00+01:00',
            },
          },
          {
            id: 'del-1',
            name: 'calendar_delete_event',
            input: { eventId: 'standup1' },
          },
          {
            id: 'del-2',
            name: 'calendar_delete_event',
            input: { eventId: 'nope' },
          },
        ],
      },
      'Asked.',
      'Moved it; left the other.',
    ];
    await c.send(id, 'Move standup to 10, or delete it');
    const [, asked] = await c.settled(id, 2);
    const move = toolPart(asked, 'tool-calendar_update_event')!.output!;
    expect(move).toMatchObject({
      status: 'pending',
      title: 'Change “Standup”',
      detail: expect.stringContaining('Move to: Fri 4 Dec, 10:00–10:15'),
    });
    const deletes = asked.parts.filter(
      (p) => p.type === 'tool-calendar_delete_event',
    );
    expect(deletes[0].output).toMatchObject({
      status: 'pending',
      title: 'Delete “Standup”',
    });
    expect(deletes[1].output).toMatchObject({
      error: expect.stringContaining("There's no event with id nope"),
    });

    await c.decide(id, move.approvalId!, { approved: true });
    await c.decide(id, deletes[0].output!.approvalId!, { approved: false });
    await c.settled(id, 3);
    const patch = calendarCalls('PATCH');
    expect(patch).toHaveLength(1);
    expect(patch[0].url.pathname).toMatch(/\/events\/standup1$/);
    expect(patch[0].body).toEqual({
      start: { dateTime: '2026-12-04T10:00:00+01:00' },
      end: { dateTime: '2026-12-04T10:15:00+01:00' },
    });
    expect(calendarCalls('DELETE')).toHaveLength(0);
  });

  it('lets people grant permissions on their own calendar only', async () => {
    const me = await account('grants');
    const auth = { type: 'bearer' } as const;
    // Nothing to give access to before connecting.
    await grant(me.token, me.agentId, ['view'], 409);
    await connect(me, []);
    await grant(me.token, me.agentId, ['everything'], 400);
    await grant(me.token, me.agentId, 'view', 400);
    await http()
      .put(`/integrations/slack/grants/${me.agentId}`)
      .auth(me.token, auth)
      .send({ permissions: ['view'] })
      .expect(400);

    // Someone else's agent: as if it doesn't exist.
    const other = await account('stranger');
    await grant(me.token, other.agentId, ['view'], 404);

    // Moving events needs seeing them: "view" comes with "update".
    const given = await grant(me.token, me.agentId, ['update', 'create']);
    expect(given.body).toEqual({
      integration: 'google_calendar',
      agentId: me.agentId,
      permissions: ['view', 'create', 'update'],
      tools: [
        'calendar_list_events',
        'calendar_busy_times',
        'calendar_create_event',
        'calendar_offer_times',
        'calendar_update_event',
      ],
    });
    await http()
      .get('/integrations/grants')
      .auth(me.token, auth)
      .expect(200)
      .expect((res) =>
        expect(res.body).toEqual([
          expect.objectContaining({
            agentId: me.agentId,
            permissions: ['view', 'create', 'update'],
          }),
        ]),
      );
    // The stranger sees none of it.
    await http()
      .get('/integrations/grants')
      .auth(other.token, auth)
      .expect(200)
      .expect([]);

    await grant(me.token, me.agentId, []);
    await http()
      .get('/integrations/grants')
      .auth(me.token, auth)
      .expect(200)
      .expect([]);

    // Disconnecting takes every grant with it.
    await grant(me.token, me.agentId, ['view', 'create', 'update', 'delete']);
    await http()
      .delete('/integrations/google')
      .auth(me.token, auth)
      .expect(204);
    expect(
      await prisma.connectionGrant.count({ where: { agentId: me.agentId } }),
    ).toBe(0);
  });

  it('lets an agent without access ask for it, and use it once given', async () => {
    const me = await account('requester');
    await connect(me, []);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const tools: (string[] | undefined)[] = [];
    let instructions = '';
    answers = [
      (call) => {
        tools.push(call.tools);
        instructions = call.instructions ?? '';
        return {
          toolCalls: [
            {
              id: 'access-1',
              name: 'request_access',
              input: {
                integration: 'google_calendar',
                permissions: ['update'],
                reason: 'To move your standup',
              },
            },
          ],
        };
      },
      "I've asked for access.",
      (call) => {
        tools.push(call.tools);
        return call.lastUserMessage?.includes('was approved and done')
          ? 'Thanks, I can see your calendar now.'
          : 'Unexpected.';
      },
    ];
    await c.send(id, 'Move my standup to 10');
    const [, asked] = await c.settled(id, 2);
    // Connected but not given: it can ask, not use.
    expect(tools[0]?.sort()).toEqual([
      'calendar_busy_times',
      'calendar_create_event',
      'calendar_delete_event',
      'calendar_list_events',
      'calendar_offer_times',
      'calendar_update_event',
      'find_best_swap',
      'find_integrations',
      'hand_off',
      'playbook_catalog',
      'playbook_create',
      'playbook_list',
      'playbook_offer',
      'playbook_pause',
      'playbook_resume',
      'playbook_start',
      'playbook_update',
      'remember',
      'request_access',
      'request_connect',
      'schedule_create',
      'schedule_delete',
      'schedule_list',
      'schedule_pause',
      'schedule_resume',
    ]);
    expect(instructions).toContain(
      "You don't have every permission on the user's connected apps. If a request needs one you lack, ask for it with request_access",
    );
    expect(instructions).not.toContain("aren't connected yet");
    const pending = toolPart(asked, 'tool-request_access')!.output!;
    expect(pending).toMatchObject({
      status: 'pending',
      title: expect.stringMatching(/^Give .+ access to Google Calendar$/),
      // Changing events needs seeing them: both are asked for.
      detail: 'See events, Change events\nWhy: To move your standup',
    });
    await http()
      .get('/integrations/grants')
      .auth(me.token, { type: 'bearer' })
      .expect(200)
      .expect([]);

    await c.decide(id, pending.approvalId!, { approved: true });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('Thanks, I can see your calendar now.');
    expect(toolPart(thread[1], 'tool-request_access')?.output).toMatchObject({
      status: 'approved',
      result: { permissions: ['view', 'update'] },
    });
    const grants = await http()
      .get('/integrations/grants')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(grants.body).toMatchObject([
      { agentId: me.agentId, permissions: ['view', 'update'] },
    ]);
    // The follow-up can still ask for the rest.
    expect(tools[1]).toContain('request_access');
  });

  it('asks for access when the agent calls a function it lost, then carries on', async () => {
    const me = await account('lost-access');
    await connect(me, ['create']);
    // Taken away from the Apps page since.
    await grant(me.token, me.agentId, []);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const look = (callId: string) => ({
      toolCalls: [
        {
          id: callId,
          name: 'calendar_list_events',
          input: {
            from: '2026-12-04T00:00:00+01:00',
            to: '2026-12-05T00:00:00+01:00',
          },
        },
      ],
    });
    answers = [
      look('look-1'),
      "I've asked for access to your calendar.",
      look('look-2'),
      'You have Standup.',
    ];
    await c.send(id, "What's on Friday?");
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_list_events')!.output!;
    expect(pending).toMatchObject({
      status: 'pending',
      action: 'request_access',
      title: expect.stringMatching(/access to Google Calendar$/),
      detail: expect.stringMatching(/^See events\nWhy: .+ needs to see events/),
    });
    expect(calendarCalls('GET')).toHaveLength(0);

    await c.decide(id, pending.approvalId!, { approved: true });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('You have Standup.');
    expect(
      toolPart(thread[2], 'tool-calendar_list_events')?.output,
    ).toMatchObject({ events: [{ title: 'Standup' }] });
    const grants = await http()
      .get('/integrations/grants')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(grants.body).toMatchObject([
      { agentId: me.agentId, permissions: ['view'] },
    ]);
  });

  /** Another agent of the account's organisation. */
  async function teammate(me: { orgId: string; agentId: string }) {
    return prisma.agent.findFirstOrThrow({
      where: { organisationId: me.orgId, id: { not: me.agentId } },
      orderBy: { position: 'asc' },
      select: { id: true, name: true, role: true },
    });
  }

  it('hands a task to a teammate, who does it in the same chat', async () => {
    const me = await account('handoff');
    await connect(me, []);
    const mate = await teammate(me);
    const { name: myName } = await prisma.agent.findUniqueOrThrow({
      where: { id: me.agentId },
    });
    await grant(me.token, mate.id, ['view']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    let mine: { tools: string[]; instructions?: string } | undefined;
    let theirs:
      | { tools: string[]; instructions?: string; note?: string; sent: string }
      | undefined;
    answers = [
      (call) => {
        mine = call;
        return {
          toolCalls: [
            {
              id: 'hand-1',
              name: 'hand_off',
              input: {
                to: mate.name,
                task: "Say what's on Friday",
                details: ['The user means 4 Dec'],
              },
            },
          ],
        };
      },
      `${mate.name} will take it from here.`,
      (call) => {
        theirs = {
          tools: call.tools,
          instructions: call.instructions,
          note: call.lastUserMessage,
          sent: JSON.stringify(call.options.prompt),
        };
        return 'You have Standup.';
      },
    ];
    await c.send(id, "What's on Friday?");
    const thread = await c.settled(id, 3);

    // It knows who can do what for this user.
    expect(mine?.tools).toContain('hand_off');
    expect(mine?.instructions).toContain(
      `${mate.name} (${mate.role}): can Google Calendar: See events`,
    );
    expect(toolPart(thread[1], 'tool-hand_off')?.output).toMatchObject({
      handoff: { agentId: mate.id, name: mate.name },
    });
    // The teammate writes the next reply, with its own access, told the task.
    expect(thread[2].metadata).toMatchObject({
      agentId: mate.id,
      handoff: {
        of: thread[1].id,
        fromAgentId: me.agentId,
        task: "Say what's on Friday",
        details: ['The user means 4 Dec'],
      },
    });
    expect(text(thread[2])).toBe('You have Standup.');
    expect(theirs?.tools).toContain('calendar_list_events');
    expect(theirs?.note).toContain("Task: Say what's on Friday");
    expect(theirs?.instructions).toContain('brought you into their chat');
    // The first agent's reply reads as a teammate's note, not its own turn.
    expect(theirs?.sent).toContain(
      `[${myName}, your teammate, replied in this chat (not you):]`,
    );

    // The conversation stays with its agent: the next message is its own.
    answers = ['Anything else?'];
    await c.send(id, 'Thanks');
    const after = await c.settled(id, 5);
    expect(after[4].metadata.agentId).toBeUndefined();
  });

  it("doesn't hand a task over while the user still owes an answer", async () => {
    const me = await account('handoff-wait');
    await connect(me, []);
    const mate = await teammate(me);
    await grant(me.token, me.agentId, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    let told = '';
    answers = [
      // Both in one step: asking to add the event, and handing over.
      {
        toolCalls: [
          {
            id: 'create-1',
            name: 'calendar_create_event',
            input: {
              title: 'Call with Ana',
              start: '2026-12-04T15:00:00+01:00',
              end: '2026-12-04T15:30:00+01:00',
            },
          },
          {
            id: 'hand-1',
            name: 'hand_off',
            input: { to: mate.name, task: 'Tell Ana about the call' },
          },
        ],
      },
      (call) => {
        told = JSON.stringify(call.options.prompt);
        return 'Waiting for your answer.';
      },
    ];
    await c.send(id, 'Add a call with Ana on Friday at 3pm, then tell her');
    const [, asked] = await c.settled(id, 2);
    // The handoff waits on the answer: nothing started, the model was told why.
    expect(toolPart(asked, 'tool-hand_off')?.output).toMatchObject({
      waitingForAnswer: true,
    });
    expect(told).toContain('what happens next depends on their answer');
    expect(await prisma.agentTask.count({ where: { userId: me.userId } })).toBe(
      0,
    );
    // The chat waits on the answer too: no new message cuts across it.
    const cut = await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/messages`,
      )
      .auth(me.token, { type: 'bearer' })
      .send({ text: 'Actually, something else' })
      .expect(409);
    expect(cut.body.message).toBe(
      'Answer the request above first, or choose Not now.',
    );

    // Turned down: the agent that asked follows up; no teammate, no task.
    answers = ["OK, I won't add it."];
    const pending = toolPart(asked, 'tool-calendar_create_event')!.output!;
    await c.decide(id, pending.approvalId!, { approved: false });
    const thread = await c.settled(id, 3);
    expect(thread[2].metadata.agentId).toBeUndefined();
    expect(text(thread[2])).toBe("OK, I won't add it.");
    expect(await prisma.agentTask.count({ where: { userId: me.userId } })).toBe(
      0,
    );
    // Answered: writing again is fine.
    answers = ['Sure.'];
    await c.send(id, 'Thanks');
    await c.settled(id, 5);
  });

  it('runs as one session until the run ends: waiting on the user, and stopped there', async () => {
    const me = await account('session');
    await connect(me, []);
    await grant(me.token, me.agentId, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const base = `/organisations/${me.orgId}/agents/${me.agentId}/conversations`;
    const running = async () =>
      (
        await http()
          .get(`${base}/${id}`)
          .auth(me.token, { type: 'bearer' })
          .expect(200)
      ).body.running as boolean;
    answers = [
      {
        toolCalls: [
          {
            id: 'create-1',
            name: 'calendar_create_event',
            input: {
              title: 'Call with Ana',
              start: '2026-12-04T15:00:00+01:00',
              end: '2026-12-04T15:30:00+01:00',
            },
          },
        ],
      },
      'Shall I add it?',
    ];
    await c.send(id, 'Add a call with Ana on Friday at 3pm');
    const [, asked] = await c.settled(id, 2);
    // The reply is written, but the run waits on the answer: still running.
    expect(await running()).toBe(true);

    // Stopped while it waits: the request goes, the run ends, no follow-up.
    await http()
      .post(`${base}/${id}/stop`)
      .auth(me.token, { type: 'bearer' })
      .expect(204);
    await vi.waitFor(async () => expect(await running()).toBe(false));
    const thread = await c.settled(id, 2);
    expect(thread).toHaveLength(2);
    expect(
      toolPart(thread[1], 'tool-calendar_create_event')?.output,
    ).toMatchObject({ status: 'expired' });
    expect(asked.id).toBe(thread[1].id);

    // Over: the chat takes a new message.
    answers = ['Hi.'];
    await c.send(id, 'Hello');
    await c.settled(id, 4);
    await vi.waitFor(async () => expect(await running()).toBe(false));
  });

  it("remembers a handed task in both agents' own chats, and won't hand it back", async () => {
    const me = await account('handoff-log');
    await connect(me, []);
    const mate = await teammate(me);
    const { name: myName } = await prisma.agent.findUniqueOrThrow({
      where: { id: me.agentId },
    });
    await grant(me.token, mate.id, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    let handBack = '';
    answers = [
      {
        toolCalls: [
          {
            id: 'hand-1',
            name: 'hand_off',
            input: {
              to: mate.name,
              task: 'Add a call with Ana on Friday at 15:00',
              details: ['Ana: ana@example.com'],
            },
          },
        ],
      },
      `${mate.name} will add it.`,
      // The teammate tries to hand it straight back: refused.
      {
        toolCalls: [
          {
            id: 'back-1',
            name: 'hand_off',
            input: { to: myName, task: 'You do it' },
          },
        ],
      },
      (call) => {
        handBack = JSON.stringify(call.options.prompt);
        return {
          toolCalls: [
            {
              id: 'create-1',
              name: 'calendar_create_event',
              input: {
                title: 'Call with Ana',
                start: '2026-12-04T15:00:00+01:00',
                end: '2026-12-04T15:30:00+01:00',
              },
            },
          ],
        };
      },
      "I've asked to add it.",
      'Added the call with Ana on Friday.',
    ];
    await c.send(id, 'Add a call with Ana on Friday at 3pm');
    const [, , asked] = await c.settled(id, 3);
    expect(handBack).toContain(
      "just handed you this task, so don't hand it back",
    );
    // The task is brought up to date just after the reply is saved.
    const task = await vi.waitFor(async () => {
      const row = await prisma.agentTask.findFirstOrThrow({
        where: { userId: me.userId },
      });
      expect(row.status).toBe('waiting');
      return row;
    });
    expect(task).toMatchObject({
      conversationId: id,
      fromAgentId: me.agentId,
      toAgentId: mate.id,
      replyId: asked.id,
      task: 'Add a call with Ana on Friday at 15:00',
      details: ['Ana: ana@example.com'],
      status: 'waiting',
      actions: [{ title: 'Add to your calendar', status: 'waiting' }],
    });

    // Approved: the teammate follows up, still on the task.
    const pending = toolPart(asked, 'tool-calendar_create_event')!.output!;
    await c.decide(id, pending.approvalId!, { approved: true });
    const thread = await c.settled(id, 4);
    expect(thread[3].metadata).toMatchObject({ agentId: mate.id });
    await vi.waitFor(async () =>
      expect(
        await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id } }),
      ).toMatchObject({
        status: 'done',
        outcome: 'Added the call with Ana on Friday.',
        actions: [{ title: 'Add to your calendar', status: 'done' }],
      }),
    );

    // Later, in the teammate's own chat: it knows, and can read up on it.
    const theirs = chat(me.token, me.orgId, mate.id);
    const later = randomUUID();
    let instructions = '';
    let tools: string[] = [];
    let details = '';
    answers = [
      (call) => {
        instructions = call.instructions ?? '';
        tools = call.tools;
        return {
          toolCalls: [
            {
              id: 'details-1',
              name: 'task_details',
              input: { id: task.id.slice(0, 8) },
            },
          ],
        };
      },
      (call) => {
        details = JSON.stringify(call.options.prompt);
        return 'Yes, I added it.';
      },
    ];
    await theirs.send(later, 'Did you add the call Ana asked for?');
    await theirs.settled(later, 2);
    expect(tools).toContain('task_details');
    expect(instructions).toContain(`[${task.id.slice(0, 8)}]`);
    expect(instructions).toContain(
      `in ${myName}'s chat, ${myName} handed you: "Add a call with Ana on Friday at 15:00" (done). Asked`,
    );
    expect(instructions).toContain('"Add to your calendar" (done)');
    expect(instructions).toContain(
      'Last said: "Added the call with Ana on Friday."',
    );
    expect(details).toContain('Added the call with Ana on Friday.');
    // What it wrote under its approval card was never shown, so isn't kept.
    expect(details).not.toContain("I've asked to add it.");

    // And the agent who handed it over, in its own chat.
    const mine = randomUUID();
    answers = [
      (call) => {
        instructions = call.instructions ?? '';
        return 'Yes.';
      },
    ];
    await c.send(mine, 'Did that get done?');
    await c.settled(mine, 2);
    expect(instructions).toContain(
      `in your chat, you handed ${mate.name}: "Add a call with Ana`,
    );
  });

  it('offers a teammate who has the access instead of giving it', async () => {
    const me = await account('handoff-choice');
    await connect(me, []);
    const mate = await teammate(me);
    await grant(me.token, mate.id, ['view']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'list-1',
            name: 'calendar_list_events',
            input: {
              from: '2026-12-04T00:00:00+01:00',
              to: '2026-12-05T00:00:00+01:00',
            },
          },
        ],
      },
      "I've asked.",
      (call) =>
        call.tools.includes('calendar_list_events') &&
        call.lastUserMessage?.includes('It needs See events on Google Calendar')
          ? 'You have Standup.'
          : 'Unexpected.',
    ];
    await c.send(id, "What's on Friday?");
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_list_events')!.output!;
    expect(pending).toMatchObject({
      action: 'request_access',
      status: 'pending',
      input: { alternatives: [{ agentId: mate.id, name: mate.name }] },
    });
    const url = `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${pending.approvalId}`;
    await http()
      .post(url)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true, choice: `handoff:${randomUUID()}` })
      .expect(400);

    await c.decide(id, pending.approvalId!, {
      approved: true,
      choice: `handoff:${mate.id}`,
    });
    const thread = await c.settled(id, 3);
    expect(thread[2].metadata).toMatchObject({
      agentId: mate.id,
      handoff: { of: thread[1].id, fromAgentId: me.agentId },
    });
    expect(text(thread[2])).toBe('You have Standup.');
    expect(
      toolPart(thread[1], 'tool-calendar_list_events')?.output,
    ).toMatchObject({
      status: 'approved',
      detail: `See events\nHanded to ${mate.name}, who has access.`,
      result: { handedOff: { agentId: mate.id, name: mate.name } },
    });
    // The agent asked wasn't given access.
    const grants = await http()
      .get('/integrations/grants')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(
      (grants.body as { agentId: string }[]).map((g) => g.agentId),
    ).toEqual([mate.id]);
  });

  it("doesn't ask again for access the agent already has", async () => {
    const me = await account('has-all');
    await connect(me, ['view', 'create', 'update', 'delete']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = ['All set.'];
    await c.send(id, 'Hi');
    await c.settled(id, 2);
    expect(model.lastCall?.tools).not.toContain('request_access');
  });

  it('drops an approved change if access was taken away meanwhile', async () => {
    const me = await account('revoked');
    await connect(me, ['create']);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'create-1',
            name: 'calendar_create_event',
            input: {
              title: 'Focus time',
              start: '2026-12-04T13:00:00+01:00',
              end: '2026-12-04T14:00:00+01:00',
            },
          },
        ],
      },
      'Asked.',
      'It could not be added.',
    ];
    await c.send(id, 'Block focus time on Friday at 1');
    const [, asked] = await c.settled(id, 2);
    const pending = toolPart(asked, 'tool-calendar_create_event')!.output!;

    await grant(me.token, me.agentId, ['view']);
    await c.decide(id, pending.approvalId!, { approved: true });
    const thread = await c.settled(id, 3);
    expect(calendarCalls('POST')).toHaveLength(0);
    expect(
      toolPart(thread[1], 'tool-calendar_create_event')?.output,
    ).toMatchObject({
      status: 'approved',
      error: expect.stringContaining('no longer has access'),
    });
  });

  describe('Gmail', () => {
    const auth = { type: 'bearer' } as const;
    const sends = () =>
      google.filter((c) => c.url.pathname.endsWith('/messages/send'));
    const raw = (call: GoogleCall) =>
      Buffer.from((call.body as { raw: string }).raw, 'base64url').toString(
        'utf8',
      );

    it('asks Google for sending when Gmail is connected, keeping Calendar', async () => {
      const me = await account('gmail-connect');
      await connect(me, ['view']);
      const start = await http()
        .post('/integrations/google/start')
        .auth(me.token, auth)
        .send({ integration: 'gmail' })
        .expect(200);
      const consent = new URL(start.body.url as string);
      const scopes = consent.searchParams.get('scope')!.split(' ');
      expect(scopes).toEqual(
        expect.arrayContaining(['openid', 'email', GMAIL_SCOPE]),
      );
      expect(scopes).not.toContain(CALENDAR_SCOPE);
      expect(consent.searchParams.get('include_granted_scopes')).toBe('true');
      const state = consent.searchParams.get('state')!;

      // Unticked on Google's screen: not connected, and said why.
      const unticked = await http()
        .get('/integrations/google/callback')
        .query({ code: 'code-1', state })
        .expect(302);
      expect(
        new URL(unticked.headers.location).searchParams.get('connect_error'),
      ).toBe("Gmail access wasn't granted: tick its box on the Google screen.");

      grantedScopes = [CALENDAR_SCOPE, GMAIL_SCOPE];
      const back = await http()
        .get('/integrations/google/callback')
        .query({ code: 'code-1', state })
        .expect(302);
      expect(back.headers.location).toBe(
        'http://app.test/apps?connected=gmail',
      );
      const row = await prisma.connection.findFirstOrThrow({
        where: { userId: me.userId },
      });
      expect(row.scopes).toEqual(
        expect.arrayContaining([CALENDAR_SCOPE, GMAIL_SCOPE]),
      );
      // The calendar grant is untouched.
      const grants = await http()
        .get('/integrations/grants')
        .auth(me.token, auth)
        .expect(200);
      expect(grants.body).toMatchObject([
        { integration: 'google_calendar', permissions: ['view'] },
      ]);
      await http()
        .post('/integrations/google/start')
        .auth(me.token, auth)
        .send({ integration: 'slack' })
        .expect(400);
    });

    it("isn't offered until Google has granted sending", async () => {
      const me = await account('gmail-unconnected');
      await connect(me, []);
      await grant(me.token, me.agentId, ['send'], 409, 'gmail');
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = ["Gmail isn't connected."];
      await c.send(id, 'Email Ana');
      await c.settled(id, 2);
      expect(model.lastCall?.tools).not.toContain('gmail_send_email');
      // It can ask the user to connect it, from the chat.
      expect(model.lastCall?.tools).toContain('request_connect');
      expect(model.lastCall?.instructions).toContain(
        "If a request needs an app the user hasn't connected, call request_connect",
      );
    });

    it('asks to connect Gmail in the chat, comes back there, and carries on', async () => {
      const me = await account('gmail-ask');
      await connect(me, ['view']);
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [
        {
          toolCalls: [
            {
              id: 'connect-1',
              name: 'request_connect',
              input: {
                integration: 'gmail',
                permissions: ['send'],
                reason: 'To send the recap to Ana',
              },
            },
          ],
        },
        "I've asked you to connect Gmail.",
        (call) =>
          call.lastUserMessage?.includes('was approved and done') &&
          call.tools?.includes('gmail_send_email')
            ? 'Gmail is connected: sending it now.'
            : 'Unexpected.',
      ];
      await c.send(id, 'Email Ana the recap');
      const [, asked] = await c.settled(id, 2);
      const pending = toolPart(asked, 'tool-request_connect')!.output!;
      expect(pending).toMatchObject({
        action: 'request_connect',
        status: 'pending',
        title: 'Connect Gmail',
        detail: 'Send email\nWhy: To send the recap to Ana',
      });

      // The card's button: Google's screen, then back to this chat.
      const returnTo = `/agents/${me.agentId}?c=${id}`;
      const start = await http()
        .post('/integrations/google/start')
        .auth(me.token, auth)
        .send({ integration: 'gmail', returnTo })
        .expect(200);
      const state = new URL(start.body.url as string).searchParams.get(
        'state',
      )!;
      grantedScopes = [CALENDAR_SCOPE, GMAIL_SCOPE];
      const back = await http()
        .get('/integrations/google/callback')
        .query({ code: 'code-1', state })
        .expect(302);
      expect(back.headers.location).toBe(
        `http://app.test${returnTo}&connected=gmail`,
      );
      // Cancelled there: back to the chat too, saying so.
      const cancelled = await http()
        .get('/integrations/google/callback')
        .query({ error: 'access_denied', state })
        .expect(302);
      const cancelledAt = new URL(cancelled.headers.location);
      expect(cancelledAt.pathname).toBe(`/agents/${me.agentId}`);
      expect(cancelledAt.searchParams.get('connect_error')).toBe(
        'You cancelled connecting Google.',
      );

      // Back in the chat, connecting approves the request.
      await c.decide(id, pending.approvalId!, { approved: true });
      const thread = await c.settled(id, 3);
      expect(text(thread[2])).toBe('Gmail is connected: sending it now.');
      expect(toolPart(thread[1], 'tool-request_connect')?.output).toMatchObject(
        {
          status: 'approved',
          result: { integration: 'gmail', permissions: ['send'] },
        },
      );
      const grants = await http()
        .get('/integrations/grants')
        .auth(me.token, auth)
        .expect(200);
      expect(grants.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            integration: 'gmail',
            permissions: ['send'],
          }),
        ]),
      );
    });

    it('gives nothing for a connect request approved without connecting', async () => {
      const me = await account('gmail-not-really');
      await connect(me, []);
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [
        {
          toolCalls: [
            {
              id: 'connect-1',
              name: 'request_connect',
              input: {
                integration: 'gmail',
                permissions: ['send'],
                reason: 'To email Ana',
              },
            },
          ],
        },
        "I've asked.",
        (call) =>
          call.lastUserMessage?.includes('was approved, but failed')
            ? 'Gmail still needs connecting.'
            : 'Unexpected.',
      ];
      await c.send(id, 'Email Ana');
      const [, asked] = await c.settled(id, 2);
      const pending = toolPart(asked, 'tool-request_connect')!.output!;
      await c.decide(id, pending.approvalId!, { approved: true });
      const thread = await c.settled(id, 3);
      expect(text(thread[2])).toBe('Gmail still needs connecting.');
      expect(toolPart(thread[1], 'tool-request_connect')?.output).toMatchObject(
        { status: 'approved', error: expect.any(String) },
      );
      expect(
        await prisma.connectionGrant.count({ where: { agentId: me.agentId } }),
      ).toBe(0);
    });

    it('comes back only to a page of the app', async () => {
      const me = await account('gmail-return');
      for (const returnTo of [
        '//evil.example',
        'https://evil.example',
        '/\\evil.example',
        'agents',
      ])
        await http()
          .post('/integrations/google/start')
          .auth(me.token, auth)
          .send({ integration: 'gmail', returnTo })
          .expect(400);
    });

    it('sends an email only once approved, exactly once, as shown', async () => {
      const me = await account('gmail-send');
      await connect(me, [], undefined, [CALENDAR_SCOPE, GMAIL_SCOPE]);
      await grant(me.token, me.agentId, ['send'], 200, 'gmail');
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [
        {
          toolCalls: [
            {
              id: 'mail-1',
              name: 'gmail_send_email',
              input: {
                to: ['ana@example.com', ' ana@example.com'],
                cc: [],
                subject: 'Friday’s call',
                body: 'Hi Ana,\n\nDoes 3pm on Friday work?\n\nJo',
              },
            },
          ],
        },
        "I've asked to send it.",
        (call) =>
          call.lastUserMessage?.includes('was approved and done')
            ? 'Sent.'
            : 'Unexpected.',
      ];
      await c.send(id, 'Email Ana about Friday');
      const [, asked] = await c.settled(id, 2);
      const pending = toolPart(asked, 'tool-gmail_send_email')!.output!;
      expect(pending).toMatchObject({
        status: 'pending',
        action: 'gmail_send_email',
        title: 'Send an email',
        detail:
          'To: ana@example.com\nSubject: Friday’s call\n\nHi Ana,\n\nDoes 3pm on Friday work?\n\nJo',
      });
      expect(sends()).toHaveLength(0);

      await c.decide(id, pending.approvalId!, { approved: true });
      const thread = await c.settled(id, 3);
      expect(text(thread[2])).toBe('Sent.');
      expect(sends()).toHaveLength(1);
      const mime = raw(sends()[0]);
      expect(mime).toContain('To: ana@example.com\r\n');
      expect(mime).not.toContain('Cc:');
      expect(mime).toContain(
        `Subject: =?UTF-8?B?${Buffer.from('Friday’s call').toString('base64')}?=`,
      );
      const body = mime.split('\r\n\r\n')[1].replace(/\r\n/g, '');
      expect(Buffer.from(body, 'base64').toString('utf8')).toBe(
        'Hi Ana,\r\n\r\nDoes 3pm on Friday work?\r\n\r\nJo',
      );
      expect(
        toolPart(thread[1], 'tool-gmail_send_email')?.output,
      ).toMatchObject({
        status: 'approved',
        result: { sent: { id: 'msg-1', to: ['ana@example.com'] } },
      });

      // Settled again (a retried step): never sent twice.
      await app.get(ApprovalsService).settle(asked.id, { expire: false });
      expect(sends()).toHaveLength(1);
    });

    it('sends the email as the user reworded it', async () => {
      const me = await account('gmail-edit');
      await connect(me, [], undefined, [CALENDAR_SCOPE, GMAIL_SCOPE]);
      await grant(me.token, me.agentId, ['send'], 200, 'gmail');
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      let note = '';
      answers = [
        {
          toolCalls: [
            {
              id: 'mail-1',
              name: 'gmail_send_email',
              input: {
                to: ['ana@example.com'],
                subject: 'Friday',
                body: 'Hi Ana, does 3pm work?',
              },
            },
          ],
        },
        "I've asked to send it.",
        (call) => {
          note = call.lastUserMessage ?? '';
          return 'Sent.';
        },
      ];
      await c.send(id, 'Email Ana');
      const [, asked] = await c.settled(id, 2);
      const pending = toolPart(asked, 'tool-gmail_send_email')!.output!;
      const base = `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${pending.approvalId}`;
      // An edit only goes with approving, and must still be an email.
      await http()
        .post(base)
        .auth(me.token, auth)
        .send({ approved: false, body: 'Hi' })
        .expect(400);
      await http()
        .post(base)
        .auth(me.token, auth)
        .send({ approved: true, body: '   ' })
        .expect(400);

      await c.decide(id, pending.approvalId!, {
        approved: true,
        body: 'Hi Ana,\n\nDoes 4pm work instead?\n\nJo',
      });
      await c.settled(id, 3);
      expect(sends()).toHaveLength(1);
      const mime = raw(sends()[0]);
      const body = mime.split('\r\n\r\n')[1].replace(/\r\n/g, '');
      expect(Buffer.from(body, 'base64').toString('utf8')).toBe(
        'Hi Ana,\r\n\r\nDoes 4pm work instead?\r\n\r\nJo',
      );
      // The agent hears what was really sent.
      expect(note).toContain('Does 4pm work instead?');
    });

    it("doesn't let other approvals be edited", async () => {
      const me = await account('edit-memory');
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [
        {
          toolCalls: [
            { id: 'mem-1', name: 'remember', input: { note: 'Fridays.' } },
          ],
        },
        "I've asked.",
        'Not saved.',
      ];
      await c.send(id, 'Remember Fridays');
      const [, asked] = await c.settled(id, 2);
      const pending = toolPart(asked, 'tool-remember')!.output!;
      await http()
        .post(
          `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${id}/approvals/${pending.approvalId}`,
        )
        .auth(me.token, auth)
        .send({ approved: true, body: 'Something else' })
        .expect(400);
      await c.decide(id, pending.approvalId!, { approved: false });
      await c.settled(id, 3);
    });

    it("turns addresses it can't send to back to the agent", async () => {
      const me = await account('gmail-bad');
      await connect(me, [], undefined, [CALENDAR_SCOPE, GMAIL_SCOPE]);
      await grant(me.token, me.agentId, ['send'], 200, 'gmail');
      const c = chat(me.token, me.orgId, me.agentId);
      const id = randomUUID();
      answers = [
        {
          toolCalls: [
            {
              id: 'mail-1',
              name: 'gmail_send_email',
              input: {
                to: ['Ana <ana@example.com>'],
                subject: 'Hi',
                body: 'Hello',
              },
            },
          ],
        },
        'I need her plain address.',
      ];
      await c.send(id, 'Email Ana');
      const [, reply] = await c.settled(id, 2);
      expect(toolPart(reply, 'tool-gmail_send_email')?.output).toEqual({
        error:
          "These aren't email addresses: Ana <ana@example.com>. Give plain addresses like ana@example.com.",
      });
      expect(sends()).toHaveLength(0);
    });
  });
});
