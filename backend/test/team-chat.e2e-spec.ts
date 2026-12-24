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

// The user's group chat with the organisation's agents: made on first
// open with everyone in it; a message goes to the lead unless it @names
// members, who answer in turn; renaming it and changing who's in it.
describe('Team chat (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  let maxWaits = 2;
  const runs: Promise<unknown>[] = [];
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
    return {
      token,
      orgId,
      agents: agents.body as { id: string; name: string }[],
    };
  }

  beforeAll(async () => {
    const steps: ReplySteps = {
      run: (_id, fn) => fn(),
      waitForDecision: () => new Promise((r) => setTimeout(r, 25)),
      get maxWaits() {
        return maxWaits;
      },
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
  });

  afterEach(async () => {
    await Promise.allSettled(runs.splice(0));
    answers = [];
    maxWaits = 2;
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('answers as the lead, or as each member named with @, in turn', async () => {
    const me = await account('team');
    const auth = { type: 'bearer' as const };
    const list = `/organisations/${me.orgId}/team-chats`;
    const [mak, koko, boki, tiko] = me.agents;

    // Made on first open: everyone, led by the first agent.
    const {
      body: [chat],
    } = await http().get(list).auth(me.token, auth).expect(200);
    const base = `${list}/${chat.id}`;
    expect(chat).toMatchObject({
      name: 'Team Trading',
      leadId: mak.id,
      agentIds: [mak.id, koko.id, boki.id, tiko.id],
      unread: false,
    });
    expect(
      (await http().get(list).auth(me.token, auth).expect(200)).body,
    ).toEqual([expect.objectContaining({ id: chat.id })]);

    const conversation = (agentId: string) =>
      `/organisations/${me.orgId}/agents/${agentId}/conversations/${chat.conversationId}`;
    const send = async (text: string) => {
      await http()
        .post(`${conversation(chat.leadId)}/messages`)
        .auth(me.token, auth)
        .send({ text })
        .expect(202);
      await Promise.allSettled(runs.splice(0));
    };
    const replies = async (agentId = mak.id) => {
      const { body } = await http()
        .get(conversation(agentId))
        .auth(me.token, auth)
        .expect(200);
      return (
        body.messages as {
          role: string;
          parts: { type: string; text?: string }[];
          metadata?: { agentId?: string };
        }[]
      )
        .filter((m) => m.role === 'assistant')
        .map((m) => [
          m.metadata?.agentId ?? null,
          m.parts.find((p) => p.type === 'text')?.text,
        ]);
    };

    // Naming no one: the lead answers.
    answers = ['Morning. Nothing urgent.'];
    await send('Morning team, anything urgent?');
    expect(await replies()).toEqual([[null, 'Morning. Nothing urgent.']]);

    // Naming two: each answers, in the order named.
    answers = ['Boki: 3 deals moving.', 'Koko: 4 tickets, all fine.'];
    await send('@Boki pipeline? And @koko, support?');
    expect((await replies()).slice(1)).toEqual([
      [boki.id, 'Boki: 3 deals moving.'],
      [koko.id, 'Koko: 4 tickets, all fine.'],
    ]);
    expect(answers).toEqual([]);

    // @all: everyone answers, in the chat's order (the lead as itself).
    answers = ['mak: on it.', 'koko: fine.', 'boki: fine.', 'tiko: fine.'];
    await send('@all quick status?');
    expect((await replies()).slice(3)).toEqual([
      [null, 'mak: on it.'],
      [koko.id, 'koko: fine.'],
      [boki.id, 'boki: fine.'],
      [tiko.id, 'tiko: fine.'],
    ]);
    expect(answers).toEqual([]);

    // Its own row in the sidebar's activity, the last writer in front;
    // the agents' own rows don't show it.
    const { body: activity } = await http()
      .get(`/organisations/${me.orgId}/activity`)
      .auth(me.token, auth)
      .expect(200);
    expect(activity).toContainEqual(
      expect.objectContaining({
        agentId: chat.id,
        status: 'done',
        detail: 'Tiko: tiko: fine.',
        conversationId: chat.conversationId,
      }),
    );
    expect(activity).toContainEqual(
      expect.objectContaining({ agentId: mak.id, status: 'ready' }),
    );

    // An agent tagging a teammate brings them in after it.
    answers = ['@Koko can you check support?', 'Support is fine.'];
    await send('Status?');
    expect((await replies()).slice(7)).toEqual([
      [null, '@Koko can you check support?'],
      [koko.id, 'Support is fine.'],
    ]);
    expect(answers).toEqual([]);

    // Not in the lead's own chats.
    const { body: own } = await http()
      .get(`/organisations/${me.orgId}/agents/${mak.id}/conversations`)
      .auth(me.token, auth)
      .expect(200);
    expect(own).toEqual([]);

    // Renamed, and mak left: koko leads now, and mak's replies stay mak's.
    await http()
      .patch(base)
      .auth(me.token, auth)
      .send({ agentIds: [] })
      .expect(400);
    const other = await account('team-other');
    await http()
      .patch(base)
      .auth(me.token, auth)
      .send({ agentIds: [koko.id, other.agents[0].id] })
      .expect(400);
    const { body: changed } = await http()
      .patch(base)
      .auth(me.token, auth)
      .send({ name: 'Launch room', agentIds: [tiko.id, koko.id, boki.id] })
      .expect(200);
    expect(changed).toMatchObject({
      name: 'Launch room',
      leadId: koko.id,
      agentIds: [koko.id, boki.id, tiko.id],
    });
    expect((await replies(koko.id)).map(([who]) => who)).toEqual([
      mak.id,
      boki.id,
      koko.id,
      mak.id,
      koko.id,
      boki.id,
      tiko.id,
      mak.id,
      koko.id,
    ]);

    // Another group, with the members picked: koko leads it.
    await http()
      .post(list)
      .auth(me.token, auth)
      .send({ name: 'BTC desk', agentIds: [] })
      .expect(400);
    await http()
      .post(list)
      .auth(me.token, auth)
      .send({ name: 'BTC desk', agentIds: [other.agents[0].id] })
      .expect(400);
    const { body: desk } = await http()
      .post(list)
      .auth(me.token, auth)
      .send({ name: ' BTC desk ', agentIds: [tiko.id, koko.id] })
      .expect(201);
    expect(desk).toMatchObject({
      name: 'BTC desk',
      leadId: koko.id,
      agentIds: [koko.id, tiko.id],
      unread: false,
    });
    expect(desk.conversationId).not.toBe(chat.conversationId);
    expect(
      (await http().get(list).auth(me.token, auth).expect(200)).body.map(
        (c: { name: string }) => c.name,
      ),
    ).toEqual(['Launch room', 'BTC desk']);
    // Someone else's group isn't theirs to open.
    await http()
      .get(`/organisations/${other.orgId}/team-chats/${desk.id}`)
      .auth(other.token, auth)
      .expect(404);

    // A new hire joins the first group only; one let go leaves both (and the next leads, if it led).
    const { body: hired } = await http()
      .post(`/organisations/${me.orgId}/agents`)
      .auth(me.token, auth)
      .send({ name: 'zed', role: 'Research' })
      .expect(201);
    await http()
      .delete(`/organisations/${me.orgId}/agents/${koko.id}`)
      .auth(me.token, auth)
      .expect(204);
    const { body: after } = await http()
      .get(base)
      .auth(me.token, auth)
      .expect(200);
    expect(after).toMatchObject({
      leadId: boki.id,
      agentIds: [boki.id, tiko.id, hired.id],
    });
    expect(
      (await http().get(`${list}/${desk.id}`).auth(me.token, auth).expect(200))
        .body,
    ).toMatchObject({ leadId: tiko.id, agentIds: [tiko.id] });
    expect((await replies(boki.id)).map(([who]) => who)).toEqual([
      mak.id,
      boki.id,
      koko.id,
      mak.id,
      koko.id,
      boki.id,
      tiko.id,
      mak.id,
      koko.id,
    ]);
  });

  it('deletes a group chat, not while it trades, and the first is not made again', async () => {
    const me = await account('team-delete');
    const auth = { type: 'bearer' as const };
    const list = `/organisations/${me.orgId}/team-chats`;
    const {
      body: [first],
    } = await http().get(list).auth(me.token, auth).expect(200);
    const { body: second } = await http()
      .post(list)
      .auth(me.token, auth)
      .send({ name: 'Desk', agentIds: [me.agents[0].id] })
      .expect(201);
    await http()
      .patch('/auth/me')
      .auth(me.token, auth)
      .send({ pinnedChats: [second.id], chatOrder: [second.id, first.id] })
      .expect(200);

    // A session running there: refused.
    const session = await prisma.tradingSession.create({
      data: {
        organisationId: me.orgId,
        userId: (
          await prisma.user.findFirstOrThrow({
            where: { email: emails.at(-1) },
          })
        ).id,
        conversationId: second.conversationId,
        mode: 'paper',
        budgetUsd: '10',
        rules: {},
        roles: {},
        roundMinutes: 15,
        timeZone: 'UTC',
        endsAt: new Date(Date.now() + 3_600_000),
        nextRoundAt: new Date(),
      },
    });
    await http()
      .delete(`${list}/${second.id}`)
      .auth(me.token, auth)
      .expect(409);
    await prisma.tradingSession.update({
      where: { id: session.id },
      data: { status: 'ended' },
    });

    // Ended: deleted with the chat, and off the pins and the order.
    await http()
      .delete(`${list}/${second.id}`)
      .auth(me.token, auth)
      .expect(204);
    expect(
      await prisma.tradingSession.count({ where: { id: session.id } }),
    ).toBe(0);
    expect(
      await prisma.conversation.count({ where: { id: second.conversationId } }),
    ).toBe(0);
    const { body: user } = await http().get('/auth/me').auth(me.token, auth);
    expect(user).toMatchObject({ pinnedChats: [], chatOrder: [first.id] });

    // Someone else's: not found. The last one too, and none is made in its place.
    const other = await account('team-delete-other');
    await http()
      .delete(`/organisations/${other.orgId}/team-chats/${first.id}`)
      .auth(other.token, auth)
      .expect(404);
    await http().delete(`${list}/${first.id}`).auth(me.token, auth).expect(204);
    const after = await http().get(list).auth(me.token, auth).expect(200);
    expect(after.body).toEqual([]);
  });
});
