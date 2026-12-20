import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, providerError, type FakeAnswer } from '@nestjs/ai/testing';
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
import {
  ChatRealtime,
  type ReplySnapshot,
} from '../src/conversations/chat-realtime.js';
import { ConversationsService } from '../src/conversations/conversations.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

interface Message {
  id: string;
  role: string;
  parts: { type: string; text?: string }[];
  metadata: { status: string; error?: string };
}

// Chatting with an agent: replies written in the background (here in-process
// instead of Inngest), published live, saved, stopped and retried.
describe('Chat (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  // Each test queues the model's answers here.
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  // The backup model; offered while `backups` is true.
  let backups = false;
  const backup = new FakeModel(() => 'Answered by the backup.', {
    modelId: 'fake-backup',
  });
  const published: { conversationId: string; snapshot: ReplySnapshot }[] = [];

  const http = () => request(app.getHttpServer());

  /** A new account, its default organisation and its first agent. */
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
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    const send = async (id: string, text: string, status = 202) => {
      // Once no run is going, as the chat's composer does.
      for (let i = 0; status === 202 && i < 100; i++) {
        const res = await http()
          .get(`${base}/${id}`)
          .auth(token, { type: 'bearer' });
        if (res.status === 404 || !res.body.running) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      return http()
        .post(`${base}/${id}/messages`)
        .auth(token, { type: 'bearer' })
        .send({ text, timeZone: 'Europe/London' })
        .expect(status);
    };
    const get = (id: string) =>
      http().get(`${base}/${id}`).auth(token, { type: 'bearer' });
    /** The conversation once its last reply is no longer being written. */
    const settled = async (id: string) => {
      for (let i = 0; i < 100; i++) {
        const res = await get(id).expect(200);
        const messages = res.body.messages as Message[];
        if (messages.at(-1)?.metadata.status !== 'streaming') return messages;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('The reply never finished');
    };
    return { token, base, send, get, settled };
  }

  const text = (message: Message) =>
    message.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      // No provider keys in tests: every agent runs on the fake model.
      .overrideProvider(AgentModels)
      .useValue({
        forAgent: async () => ({
          model,
          provider: 'ANTHROPIC',
          modelId: 'fake-model',
        }),
        fallbacksFor: async () =>
          backups
            ? [{ model: backup, provider: 'OPENAI', modelId: 'fake-backup' }]
            : [],
      })
      // No Inngest in tests: write the reply here, and record what's published.
      .overrideProvider(ChatQueue)
      .useFactory({
        factory: (
          replies: AgentReplyService,
          conversations: ConversationsService,
        ) => ({
          // The reply, then the run's end (ReplyRunner's last step).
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
        publish: async (conversationId: string, snapshot: ReplySnapshot) => {
          published.push({ conversationId, snapshot });
        },
        publishRun: async () => undefined,
        replyStarted: () => undefined,
        token: async (conversationId: string) => ({
          key: 'test-key',
          channel: `conversation:${conversationId}`,
          topic: 'message',
        }),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterEach(() => {
    answers = [];
    backups = false;
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('writes the reply in the background, publishes it, saves it, and sends the history next time', async () => {
    const chat = await account('chat');
    const id = randomUUID();

    answers = ['Hello! How can I help?'];
    const sent = await chat.send(id, 'Hi there');
    expect(sent.body).toMatchObject({
      conversationId: id,
      userMessage: { role: 'user', metadata: { status: 'done' } },
      assistantMessage: {
        role: 'assistant',
        parts: [],
        metadata: { status: 'streaming' },
      },
    });
    const replyId = sent.body.assistantMessage.id as string;

    const messages = await chat.settled(id);
    expect(messages.map((m) => [m.role, m.metadata.status, text(m)])).toEqual([
      ['user', 'done', 'Hi there'],
      ['assistant', 'done', 'Hello! How can I help?'],
    ]);
    expect(messages[1].id).toBe(replyId);
    const stored = await prisma.message.findUnique({ where: { id: replyId } });
    expect(stored).toMatchObject({
      model: 'fake-model',
      inputTokens: 10,
      outputTokens: 10,
      finishReason: 'stop',
    });
    // The last snapshot published is the finished reply.
    const last = published.filter((p) => p.conversationId === id).at(-1);
    expect(last?.snapshot).toMatchObject({
      messageId: replyId,
      status: 'done',
    });

    // The agent knows when it is and that it's a chat.
    expect(model.lastCall?.instructions).toContain('(Europe/London)');
    expect(model.lastCall?.instructions).toContain(
      "You're in a live chat with chat-",
    );

    answers = ['You said hi.'];
    await chat.send(id, 'What did I say?');
    await chat.settled(id);
    expect(model.lastCall?.lastUserMessage).toBe('What did I say?');
    expect(JSON.stringify(model.lastCall?.options.prompt)).toContain(
      'Hello! How can I help?',
    );

    const list = await http()
      .get(chat.base)
      .auth(chat.token, { type: 'bearer' })
      .expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({ id, title: 'Hi there' }),
    ]);
  });

  it('keeps a failed reply with its reason, and writes it again on retry', async () => {
    const chat = await account('refused');
    const id = randomUUID();
    answers = [providerError(401, { message: 'invalid x-api-key' })];
    const sent = await chat.send(id, 'Hello');
    const failed = await chat.settled(id);
    expect(failed[1].metadata).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('rejected the API key'),
    });
    // The user's message stays, so a reload still shows what they asked.
    expect(text(failed[0])).toBe('Hello');

    answers = ['Back on track.'];
    await http()
      .post(
        `${chat.base}/${id}/messages/${sent.body.assistantMessage.id}/retry`,
      )
      .auth(chat.token, { type: 'bearer' })
      .send({})
      .expect(202);
    const retried = await chat.settled(id);
    expect(retried).toHaveLength(2);
    expect(retried[1].metadata.status).toBe('done');
    expect(text(retried[1])).toBe('Back on track.');
  });

  it('stops a reply on request, keeping what was written, and frees the conversation', async () => {
    const chat = await account('stop');
    const id = randomUUID();
    answers = [{ text: 'word '.repeat(200), chunkDelay: 20 }];
    await chat.send(id, 'Write a lot');
    // One reply at a time.
    await chat.send(id, 'And another', 409);
    await new Promise((r) => setTimeout(r, 300));
    await http()
      .post(`${chat.base}/${id}/stop`)
      .auth(chat.token, { type: 'bearer' })
      .expect(204);
    const messages = await chat.settled(id);
    expect(messages[1].metadata.status).toBe('stopped');
    expect(text(messages[1]).length).toBeGreaterThan(0);
    expect(text(messages[1]).length).toBeLessThan('word '.repeat(200).length);

    answers = ['Next.'];
    await chat.send(id, 'Next one');
    expect((await chat.settled(id)).at(-1)?.metadata.status).toBe('done');
  });

  it("ends a stopped reply whose writer is gone (restarted, stuck in a tool), and a late writer can't undo it", async () => {
    const chat = await account('stop-gone');
    const id = randomUUID();
    answers = ['Scanning the markets…'];
    const sent = await chat.send(id, '/opportunities');
    await chat.settled(id);
    // As if its process died mid-reply: still being written, the chat running, nobody writing it.
    const replyId = sent.body.assistantMessage.id as string;
    await prisma.message.update({
      where: { id: replyId },
      data: { status: 'STREAMING' },
    });
    await prisma.conversation.update({
      where: { id },
      data: { runningSince: new Date() },
    });
    expect((await chat.get(id).expect(200)).body.running).toBe(true);

    await http()
      .post(`${chat.base}/${id}/stop`)
      .auth(chat.token, { type: 'bearer' })
      .expect(204);
    let body: { running: boolean; messages: Message[] } | undefined;
    for (let i = 0; i < 80; i++) {
      body = (await chat.get(id).expect(200)).body;
      if (!body!.running) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(body!.running).toBe(false);
    expect(body!.messages[1].metadata.status).toBe('stopped');
    expect(text(body!.messages[1])).toBe('Scanning the markets…');

    // The stuck writer finishing later leaves it stopped.
    const late = await app.get(ConversationsService).finishReply(id, replyId, {
      status: 'DONE',
      parts: [{ type: 'text', text: 'Done after all.' }],
    });
    expect(late.metadata?.status).toBe('stopped');

    answers = ['Next.'];
    await chat.send(id, 'Next one');
    expect((await chat.settled(id)).at(-1)?.metadata.status).toBe('done');
  }, 20_000);

  describe('when the model is overloaded', () => {
    const overloaded = providerError(503, {
      message: 'This model is currently experiencing high demand.',
    });

    it('answers with a backup model, and records which', async () => {
      const chat = await account('backup');
      const id = randomUUID();
      backups = true;
      answers = [overloaded, overloaded, overloaded]; // every retry
      const sent = await chat.send(id, 'Hi');
      const messages = await chat.settled(id);
      expect(text(messages[1])).toBe('Answered by the backup.');
      expect(
        await prisma.message.findUnique({
          where: { id: sent.body.assistantMessage.id },
        }),
      ).toMatchObject({ aiProvider: 'OPENAI', model: 'fake-backup' });
    }, 30_000);

    it("says it's the provider's problem when no model can answer", async () => {
      const chat = await account('overloaded');
      const id = randomUUID();
      answers = [overloaded, overloaded, overloaded];
      await chat.send(id, 'Hi');
      const messages = await chat.settled(id);
      expect(messages[1].metadata.status).toBe('failed');
      expect(messages[1].metadata.error).toContain('is overloaded right now');
    }, 30_000);
  });

  it('keeps conversations, and their live replies, private to the user who started them', async () => {
    const owner = await account('owner');
    const id = randomUUID();
    answers = ['Hi.'];
    await owner.send(id, 'Hello');
    await owner.settled(id);
    await http()
      .get(`${owner.base}/${id}/realtime-token`)
      .auth(owner.token, { type: 'bearer' })
      .expect(200)
      .expect((res) => expect(res.body.channel).toBe(`conversation:${id}`));

    const other = await account('other');
    // Another organisation's agent: not even a member.
    await http()
      .get(`${owner.base}/${id}`)
      .auth(other.token, { type: 'bearer' })
      .expect(403);
    await http()
      .get(`${owner.base}/${id}/realtime-token`)
      .auth(other.token, { type: 'bearer' })
      .expect(403);
    // Their own agent, but someone else's conversation id.
    await other.send(id, 'Mine now?', 404);
    await http()
      .get(`${other.base}/${id}/realtime-token`)
      .auth(other.token, { type: 'bearer' })
      .expect(404);

    await http()
      .delete(`${owner.base}/${id}`)
      .auth(owner.token, { type: 'bearer' })
      .expect(204);
    await owner.get(id).expect(404);
  });

  it("marks every one of the agent's conversations read when its chat is opened, so no badge is left", async () => {
    const me = await account('badge');
    const [a, b] = [randomUUID(), randomUUID()];
    answers = ['Morning brief.', 'Hi.'];
    await me.send(a, 'Brief me');
    await me.settled(a);
    await me.send(b, 'Hello');
    await me.settled(b);
    const unread = async () =>
      (
        await http().get(me.base).auth(me.token, { type: 'bearer' }).expect(200)
      ).body.filter((c: { unread: boolean }) => c.unread).length;
    expect(await unread()).toBe(2);

    // Opening the chat on one of them: both are seen.
    await http()
      .post(`${me.base}/${b}/read`)
      .auth(me.token, { type: 'bearer' })
      .expect(204);
    expect(await unread()).toBe(0);
    await http()
      .post(`${me.base}/${randomUUID()}/read`)
      .auth(me.token, { type: 'bearer' })
      .expect(404);
  });

  it('refuses an empty message or an unknown time zone', async () => {
    const { token, base } = await account('empty');
    await http()
      .post(`${base}/${randomUUID()}/messages`)
      .auth(token, { type: 'bearer' })
      .send({ text: '   ' })
      .expect(400);
    await http()
      .post(`${base}/${randomUUID()}/messages`)
      .auth(token, { type: 'bearer' })
      .send({ text: 'Hi', timeZone: 'Mars/Olympus' })
      .expect(400);
  });
});
