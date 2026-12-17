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
import {
  ScheduleQueue,
  type ScheduleDue,
} from '../src/schedules/schedule-queue.js';

interface Part {
  type: string;
  text?: string;
  toolCallId?: string;
  state?: string;
  output?: { approvalId?: string; status?: string; [k: string]: unknown };
}
interface Message {
  id: string;
  role: string;
  parts: Part[];
  metadata: { status: string };
}

// Agents' tools: lookups that run as the reply is written, and actions that
// wait for the user's approval, then happen, and the agent follows up. The
// background run's steps run in-process here (Inngest in production).
describe('Agent tools (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  /** What the sidebar was told, in order: a reply starting, or growing. */
  let live: { conversationId: string; event: 'started' | 'snapshot' }[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  /** Waits (of 25 ms) before unanswered approvals expire. */
  let maxWaits = 400;
  const runs: Promise<unknown>[] = [];
  /** Schedules handed to Inngest (recorded here instead). */
  const planned: ScheduleDue[] = [];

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
    return { token, orgId, agentId: agents.body[0].id as string, email };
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
          .send({ text })
          .expect(202);
      },
      get,
      /** The thread once `n` messages are there and none is being written. */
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
      decide: (id: string, approvalId: string, body: object, status = 201) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send(body)
          .expect(status),
    };
  }

  const text = (m: Message) =>
    m.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('');
  const toolPart = (m: Message, type: string) =>
    m.parts.find((p) => p.type === type);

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
          decided: async () => undefined, // the steps above poll instead
        }),
        inject: [ReplyRunner],
      })
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async (conversationId: string) => {
          live.push({ conversationId, event: 'snapshot' });
        },
        publishRun: async () => undefined,
        replyStarted: (conversationId: string) => {
          live.push({ conversationId, event: 'started' });
        },
        token: async () => ({}),
      })
      .overrideProvider(ScheduleQueue)
      .useValue({
        plan: async (due: ScheduleDue) => {
          planned.push(due);
        },
        changed: async () => undefined,
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterEach(async () => {
    await Promise.allSettled(runs.splice(0));
    answers = [];
    maxWaits = 400;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('offers remember, asks to connect its apps, and says which tools are not connected', async () => {
    const me = await account('unconnected-tools');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['gmail', 'notion'] },
    });
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'find-1',
            name: 'find_integrations',
            input: { query: 'email' },
          },
        ],
      },
      "Gmail isn't connected yet.",
    ];
    await c.send(id, 'Check my email');
    const [, reply] = await c.settled(id, 2);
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
    // It looks the app up: Gmail can be connected from the chat.
    expect(
      reply.parts.find((p) => p.type === 'tool-find_integrations')?.output,
    ).toMatchObject({
      found: [
        {
          integration: 'gmail',
          status: 'not_connected',
          permissions: [{ key: 'send', label: 'Send email', granted: false }],
        },
      ],
    });
    // Notion doesn't exist.
    expect(model.lastCall?.instructions).toContain(
      "These tools of yours aren't connected yet: notion. If a request needs one, ask for it with request_connect",
    );
  });

  it('asks before saving to memory, saves once approved, and follows up', async () => {
    const me = await account('remember');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'mem-1',
            name: 'remember',
            input: { note: 'Treasury reports go out on Fridays.' },
          },
        ],
      },
      "I've asked to remember that.",
      (call) =>
        call.lastUserMessage?.includes('was approved and done')
          ? 'Saved: I will remember it.'
          : 'Unexpected follow-up.',
    ];
    await c.send(id, 'Remember: treasury reports go out on Fridays.');
    const [, asked] = await c.settled(id, 2);
    // Only the card: what the agent wrote under it isn't shown.
    expect(text(asked)).toBe('');
    const pending = toolPart(asked, 'tool-remember')!;
    expect(pending.output).toMatchObject({
      status: 'pending',
      title: 'Save to memory',
      detail: 'Treasury reports go out on Fridays.',
    });
    // Nothing saved yet.
    expect(
      (await prisma.agent.findUnique({ where: { id: me.agentId } }))?.memory,
    ).not.toContain('Fridays');

    const approvalId = pending.output!.approvalId!;
    const decided = await c.decide(id, approvalId, { approved: true });
    expect(decided.body).toMatchObject({ approvalId, status: 'approved' });
    await c.decide(id, approvalId, { approved: false }, 409);

    const thread = await c.settled(id, 3);
    expect(thread.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'assistant',
    ]);
    expect(text(thread[2])).toBe('Saved: I will remember it.');
    expect(toolPart(thread[1], 'tool-remember')?.output).toMatchObject({
      status: 'approved',
      result: { saved: 'Treasury reports go out on Fridays.' },
    });
    const agent = await prisma.agent.findUnique({ where: { id: me.agentId } });
    expect(agent?.memory.match(/Fridays/g)).toHaveLength(1);
    // The next reply knows it.
    answers = ['Noted.'];
    await c.send(id, 'Thanks');
    await c.settled(id, 5);
    expect(model.lastCall?.instructions).toContain(
      '- Treasury reports go out on Fridays.',
    );
    // Each reply (the first, the follow-up, the next) shows the agent
    // working from its start, while it's thinking, before any words.
    const here = live.filter((e) => e.conversationId === id);
    expect(here.filter((e) => e.event === 'started')).toHaveLength(3);
    expect(here[0].event).toBe('started');
  });

  it("doesn't save what's turned down, and tells the agent why", async () => {
    const me = await account('deny');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const before = (await prisma.agent.findUnique({
      where: { id: me.agentId },
    }))!.memory;
    answers = [
      {
        toolCalls: [
          {
            id: 'mem-1',
            name: 'remember',
            input: { note: 'The CEO likes long reports.' },
          },
        ],
      },
      'Asked.',
      (call) =>
        call.lastUserMessage?.includes('"Not true"')
          ? 'Understood, not saved.'
          : 'Hmm.',
    ];
    await c.send(id, 'Remember the CEO likes long reports');
    const [, asked] = await c.settled(id, 2);
    const approvalId = toolPart(asked, 'tool-remember')!.output!.approvalId!;
    await c.decide(id, approvalId, { approved: false, reason: 'Not true' });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('Understood, not saved.');
    expect(toolPart(thread[1], 'tool-remember')?.output).toMatchObject({
      status: 'denied',
      reason: 'Not true',
    });
    expect(
      (await prisma.agent.findUnique({ where: { id: me.agentId } }))?.memory,
    ).toBe(before);
  });

  it('proposes a schedule as a card, and creates it as the user changed it', async () => {
    const me = await account('schedule');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      // A timetable it can't run on: told why, so it can ask again.
      {
        toolCalls: [
          {
            id: 'sch-0',
            name: 'schedule_create',
            input: {
              name: 'Inbox',
              instruction: 'Summarise my unread email.',
              repeat: 'weekly',
              time: '08:00',
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            id: 'sch-1',
            name: 'schedule_create',
            input: {
              name: 'Morning inbox',
              instruction: 'Summarise my unread email.',
              repeat: 'weekly',
              time: '08:00',
              days: ['Monday', 'thu'],
            },
          },
        ],
      },
      "I've proposed a schedule.",
      (call) =>
        call.lastUserMessage?.includes('was approved and done')
          ? "It's scheduled."
          : 'Unexpected follow-up.',
    ];
    await c.send(id, 'Summarise my inbox every Monday and Thursday at 8');
    const [, asked] = await c.settled(id, 2);
    expect(toolPart(asked, 'tool-schedule_create')?.output).toEqual({
      error: 'Pick the days it runs.',
    });
    const card = asked.parts.filter(
      (p) => p.type === 'tool-schedule_create',
    )[1] as unknown as { output: { approvalId: string } };
    expect(card.output).toMatchObject({
      status: 'pending',
      title: 'Create a schedule',
      detail: 'Morning inbox · Every Mon and Thu at 08:00',
      input: {
        name: 'Morning inbox',
        repeat: 'weekly',
        time: '08:00',
        days: [1, 4],
        timeZone: 'UTC',
      },
    });
    const approvalId = card.output.approvalId;
    // Nothing until the user creates it.
    expect(
      await prisma.schedule.count({ where: { agentId: me.agentId } }),
    ).toBe(0);

    // Changed on the card: checked, then created as changed.
    const bad = await c.decide(
      id,
      approvalId,
      { approved: true, input: { repeat: 'interval', everyMinutes: 0 } },
      400,
    );
    expect(bad.body.message).toBe('Pick an interval from 1 minute to 7 days.');
    await c.decide(id, approvalId, {
      approved: true,
      input: { name: 'Inbox check', repeat: 'interval', everyMinutes: 30 },
    });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe("It's scheduled.");
    const created = await prisma.schedule.findFirstOrThrow({
      where: { agentId: me.agentId },
    });
    expect(created).toMatchObject({
      name: 'Inbox check',
      instruction: 'Summarise my unread email.',
      repeat: 'interval',
      everyMinutes: 30,
      timeZone: 'UTC',
    });
    const done = thread[1].parts.filter(
      (p) => p.type === 'tool-schedule_create',
    )[1] as unknown as { output: unknown };
    expect(done.output).toMatchObject({
      status: 'approved',
      detail: 'Inbox check · Every 30 minutes',
      result: {
        scheduleId: created.id,
        name: 'Inbox check',
        summary: 'Every 30 minutes',
      },
    });
    expect(planned.at(-1)?.scheduleId).toBe(created.id);
  });

  it("sees, pauses, resumes and (once approved) deletes the user's schedules", async () => {
    const me = await account('schedule-manage');
    const c = chat(me.token, me.orgId, me.agentId);
    const { body: schedule } = await http()
      .post(`/organisations/${me.orgId}/schedules`)
      .auth(me.token, { type: 'bearer' })
      .send({
        agentId: me.agentId,
        name: 'Morning inbox',
        instruction: 'Summarise my unread email.',
        repeat: 'daily',
        time: '08:00',
        timeZone: 'UTC',
      })
      .expect(201);
    const which = { scheduleId: schedule.id as string };
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'l-1', name: 'schedule_list', input: {} }] },
      {
        toolCalls: [
          {
            id: 'p-0',
            name: 'schedule_pause',
            input: { scheduleId: 'nope' },
          },
        ],
      },
      { toolCalls: [{ id: 'p-1', name: 'schedule_pause', input: which }] },
      { toolCalls: [{ id: 'r-1', name: 'schedule_resume', input: which }] },
      { toolCalls: [{ id: 'd-1', name: 'schedule_delete', input: which }] },
      'Asked to delete it.',
      (call) =>
        call.lastUserMessage?.includes('was approved and done')
          ? 'Deleted.'
          : 'Unexpected follow-up.',
    ];
    await c.send(id, 'Stop my morning inbox job, then delete it');
    const [, reply] = await c.settled(id, 2);
    expect(toolPart(reply, 'tool-schedule_list')?.output).toEqual({
      schedules: [
        {
          id: schedule.id,
          name: 'Morning inbox',
          agent: expect.any(String),
          summary: 'Every day at 08:00',
          status: 'active',
          next: expect.stringMatching(/08:00$/),
          running: false,
          instruction: 'Summarise my unread email.',
        },
      ],
    });
    const pauses = reply.parts.filter((p) => p.type === 'tool-schedule_pause');
    expect(pauses.map((p) => p.output)).toEqual([
      {
        error:
          "There's no schedule with that id. Call schedule_list to see them.",
      },
      { paused: true, name: 'Morning inbox' },
    ]);
    expect(toolPart(reply, 'tool-schedule_resume')?.output).toMatchObject({
      resumed: true,
      name: 'Morning inbox',
    });
    const asked = toolPart(reply, 'tool-schedule_delete')?.output;
    expect(asked).toMatchObject({
      status: 'pending',
      title: 'Delete a schedule',
      detail: 'Morning inbox · Every day at 08:00',
    });
    // Paused, then resumed; still there until the user approves.
    const row = await prisma.schedule.findUniqueOrThrow({
      where: { id: schedule.id },
    });
    expect(row).toMatchObject({ paused: false, version: 2 });

    await c.decide(id, asked!.approvalId!, { approved: true });
    const thread = await c.settled(id, 3);
    expect(text(thread[2])).toBe('Deleted.');
    expect(await prisma.schedule.count({ where: { id: schedule.id } })).toBe(0);
  });

  it('gives up on a request nobody answers, without a follow-up', async () => {
    const me = await account('expire');
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    maxWaits = 2;
    answers = [
      {
        toolCalls: [
          { id: 'mem-1', name: 'remember', input: { note: 'Something.' } },
        ],
      },
      'Asked.',
    ];
    await c.send(id, 'Remember something');
    await Promise.allSettled(runs.splice(0));
    const thread = await c.settled(id, 2);
    expect(thread).toHaveLength(2);
    const output = toolPart(thread[1], 'tool-remember')!.output!;
    expect(output.status).toBe('expired');
    await c.decide(id, output.approvalId!, { approved: true }, 409);
  });

  it("only lets the user it asked decide, and doesn't offer members actions they can't approve", async () => {
    const owner = await account('owner');
    const c = chat(owner.token, owner.orgId, owner.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'mem-1', name: 'remember', input: { note: 'X.' } }] },
      'Asked.',
    ];
    await c.send(id, 'Remember X');
    const [, asked] = await c.settled(id, 2);
    const approvalId = toolPart(asked, 'tool-remember')!.output!.approvalId!;

    // A member of the same organisation: someone else's conversation.
    const member = await account('member');
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: member.email },
    });
    await prisma.membership.create({
      data: { userId: user.id, organisationId: owner.orgId, role: 'MEMBER' },
    });
    const theirs = chat(member.token, owner.orgId, owner.agentId);
    await theirs.decide(id, approvalId, { approved: true }, 404);

    // Their own chat with the agent: no memory tool (they couldn't approve it).
    answers = ['Hello.'];
    const own = randomUUID();
    await theirs.send(own, 'Hi');
    await theirs.settled(own, 2);
    expect(model.lastCall?.tools).not.toContain('remember');

    await c.decide(id, approvalId, { approved: 'yes' }, 400);
    answers = ['Fine.'];
    await c.decide(id, approvalId, { approved: false });
    await c.settled(id, 3);
  });
});
