import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AgentModels } from '../src/ai/agent-models.service.js';
import { AppModule } from '../src/app.module.js';
import { AgentReplyService } from '../src/conversations/agent-reply.service.js';
import {
  ChatQueue,
  type ReplyRequest,
} from '../src/conversations/chat-queue.js';
import { ChatRealtime } from '../src/conversations/chat-realtime.js';
import { ConversationsService } from '../src/conversations/conversations.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  ScheduleQueue,
  type ScheduleDue,
} from '../src/schedules/schedule-queue.js';
import { SchedulesService } from '../src/schedules/schedules.service.js';

interface Schedule {
  id: string;
  name: string;
  summary: string;
  status: string;
  nextRunAt: string | null;
  pausedReason: string | null;
  conversationId: string | null;
  lastRun: { outcome: string; manual: boolean } | null;
  agent: { id: string; name: string };
}

// Schedules: made, listed, edited, paused and run, each change handed to
// Inngest (recorded here instead), and each due run sent to the agent.
describe('Schedules (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let schedules: SchedulesService;
  const emails: string[] = [];
  const model = new FakeModel(() => 'Here is your summary.', {
    modelId: 'fake-model',
  });
  /** What was handed to Inngest. */
  const planned: ScheduleDue[] = [];
  const changed: { scheduleId: string; version: number }[] = [];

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
    const base = `/organisations/${orgId}/schedules`;
    const as = {
      get: (path = '') =>
        http().get(`${base}${path}`).auth(token, { type: 'bearer' }),
      post: (path = '', body: object = {}) =>
        http()
          .post(`${base}${path}`)
          .auth(token, { type: 'bearer' })
          .send(body),
      patch: (path: string, body: object) =>
        http()
          .patch(`${base}${path}`)
          .auth(token, { type: 'bearer' })
          .send(body),
      delete: (path: string) =>
        http().delete(`${base}${path}`).auth(token, { type: 'bearer' }),
    };
    return {
      token,
      orgId,
      agentId: agents.body[0].id as string,
      otherAgentId: agents.body[1].id as string,
      ...as,
    };
  }

  /** The conversation once its reply is written. */
  async function settled(conversationId: string) {
    for (let i = 0; i < 100; i++) {
      const last = await prisma.message.findFirst({
        where: { conversationId, role: 'ASSISTANT' },
        orderBy: { seq: 'desc' },
      });
      if (last && last.status !== 'STREAMING') return last;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('The reply never finished');
  }

  beforeAll(async () => {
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
      // No Inngest in tests: replies written here, schedules recorded.
      .overrideProvider(ChatQueue)
      .useFactory({
        factory: (
          replies: AgentReplyService,
          conversations: ConversationsService,
        ) => ({
          enqueue: async (req: ReplyRequest) => {
            void replies
              .write(req)
              .finally(() => conversations.endRun(req.conversationId));
          },
        }),
        inject: [AgentReplyService, ConversationsService],
      })
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async () => undefined,
        publishRun: async () => undefined,
        replyStarted: () => undefined,
      })
      .overrideProvider(ScheduleQueue)
      .useValue({
        plan: async (due: ScheduleDue) => {
          planned.push(due);
        },
        changed: async (scheduleId: string, version: number) => {
          changed.push({ scheduleId, version });
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    schedules = app.get(SchedulesService);
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('makes a schedule, hands its runs to Inngest, and runs it when due', async () => {
    const me = await account('schedules');
    const daily = {
      agentId: me.agentId,
      name: 'Morning inbox',
      instruction: 'Summarise my unread email.',
      repeat: 'weekdays',
      time: '08:00',
      timeZone: 'Africa/Lagos',
    };

    // What it would need to run, refused with why.
    for (const [body, message] of [
      [{ ...daily, repeat: 'weekly' }, 'Pick the days it runs.'],
      [
        { ...daily, timeZone: 'Mars/Base' },
        "That time zone isn't one we know.",
      ],
      [
        { ...daily, repeat: 'once', runAt: '2020-01-01T08:00:00Z' },
        'Pick a time in the future.',
      ],
    ] as const) {
      const res = await me.post('', body).expect(400);
      expect(res.body.message).toBe(message);
    }
    // An agent of another organisation isn't the user's to schedule.
    const stranger = await account('stranger');
    await me.post('', { ...daily, agentId: stranger.agentId }).expect(404);

    const { body: made } = (await me.post('', daily).expect(201)) as {
      body: Schedule;
    };
    expect(made).toMatchObject({
      name: 'Morning inbox',
      summary: 'Weekdays at 08:00',
      status: 'active',
      lastRun: null,
      conversationId: null,
      agent: { id: me.agentId },
    });
    expect(planned.at(-1)).toEqual({
      scheduleId: made.id,
      version: 0,
      at: made.nextRunAt,
    });
    // Others don't see it, or change it.
    expect((await stranger.get().expect(200)).body).toEqual([]);
    await stranger.patch(`/${made.id}`, { paused: true }).expect(404);

    // Due: the agent is sent its instruction, in the schedule's conversation.
    const next = await schedules.due(planned.at(-1)!);
    expect(next).toMatchObject({ scheduleId: made.id, version: 0 });
    expect(new Date(next!.at) > new Date(made.nextRunAt!)).toBe(true);
    const [listed] = (await me.get().expect(200)).body as Schedule[];
    expect(listed.conversationId).toBeTruthy();
    const reply = await settled(listed.conversationId!);
    expect(reply.status).toBe('DONE');
    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: listed.conversationId! },
    });
    expect(conversation.title).toBe('Morning inbox');
    const { body: runs } = await me.get(`/${made.id}/runs`).expect(200);
    expect(runs).toMatchObject([{ outcome: 'done', manual: false }]);

    // Paused: its waiting run is cancelled, and nothing new is planned.
    const plannedBefore = planned.length;
    const { body: paused } = await me
      .patch(`/${made.id}`, { paused: true })
      .expect(200);
    expect(paused).toMatchObject({ status: 'paused', nextRunAt: null });
    expect(changed.at(-1)).toEqual({ scheduleId: made.id, version: 1 });
    expect(planned.length).toBe(plannedBefore);
    // A run planned before the change does nothing.
    expect(await schedules.due(next!)).toBeNull();

    // Going again, on a new timetable: planned for its new time.
    const { body: resumed } = await me
      .patch(`/${made.id}`, { paused: false, repeat: 'daily', time: '18:30' })
      .expect(200);
    expect(resumed).toMatchObject({
      status: 'active',
      summary: 'Every day at 18:30',
    });
    expect(planned.at(-1)).toEqual({
      scheduleId: made.id,
      version: 2,
      at: resumed.nextRunAt,
    });

    // Every 2 minutes: counted from the change, its first run 2 minutes on.
    const before = Date.now();
    const { body: every } = await me
      .patch(`/${made.id}`, { repeat: 'interval', everyMinutes: 2 })
      .expect(200);
    expect(every.summary).toBe('Every 2 minutes');
    const first = new Date(every.nextRunAt).getTime() - before;
    expect(first).toBeGreaterThanOrEqual(2 * 60_000 - 1000);
    expect(first).toBeLessThanOrEqual(2 * 60_000 + 5000);
    expect(planned.at(-1)).toEqual({
      scheduleId: made.id,
      version: 3,
      at: every.nextRunAt,
    });
    // Its next after a run: 2 minutes after that run's time.
    const after = await schedules.due(planned.at(-1)!);
    expect(
      new Date(after!.at).getTime() - new Date(every.nextRunAt).getTime(),
    ).toBe(2 * 60_000);
    await settled(listed.conversationId!);
    const resumedNext = (await me.get().expect(200)).body[0].nextRunAt;

    // Run now: started at once; the timetable stays.
    await settled(listed.conversationId!);
    const { body: now } = await me.post(`/${made.id}/run`).expect(200);
    expect(now).toMatchObject({ manual: true });
    const [afterRun] = (await me.get().expect(200)).body as Schedule[];
    expect(afterRun.nextRunAt).toBe(resumedNext);
    await settled(listed.conversationId!);

    // A one-off is done once it has run.
    const runAt = new Date(Date.now() + 60 * 60_000).toISOString();
    const { body: once } = await me
      .post('', { ...daily, repeat: 'once', runAt, name: 'Remind me' })
      .expect(201);
    expect(once.summary).toMatch(/^Once, /);
    expect(await schedules.due(planned.at(-1)!)).toBeNull();
    await settled(
      (await prisma.schedule.findUniqueOrThrow({ where: { id: once.id } }))
        .conversationId,
    );
    const oneOff = ((await me.get().expect(200)).body as Schedule[]).find(
      (s) => s.id === once.id,
    );
    expect(oneOff).toMatchObject({ status: 'done', nextRunAt: null });

    // Deleted: gone, and its waiting run cancelled.
    await me.delete(`/${made.id}`).expect(204);
    expect(changed.at(-1)).toEqual({ scheduleId: made.id, version: 4 });
    await me.get(`/${made.id}/runs`).expect(404);
  });

  it('pauses a schedule whose runs keep failing', async () => {
    const me = await account('failing');
    const { body: made } = await me
      .post('', {
        agentId: me.agentId,
        name: 'Every hour',
        instruction: 'Check the wallet.',
        repeat: 'interval',
        everyMinutes: 60,
        timeZone: 'UTC',
      })
      .expect(201);
    await prisma.scheduleRun.createMany({
      data: [1, 2, 3].map(() => ({
        scheduleId: made.id,
        status: 'failed',
        note: "Couldn't start the run.",
      })),
    });
    expect(await schedules.due(planned.at(-1)!)).toBeNull();
    const [listed] = (await me.get().expect(200)).body as Schedule[];
    expect(listed).toMatchObject({
      status: 'paused',
      pausedReason: 'Paused after 3 failed runs in a row.',
    });
  });
});
