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
import { TelegramApi, TelegramError } from '../src/telegram/telegram.api.js';

/** A key BotFather might give: the bot's id, then its secret. */
const key = (botId: number) => `${botId}:${'A'.repeat(35)}`;

// Talking to an agent on Telegram with your own bot: connecting it by its
// key, pairing your account, messages to the agent, and its replies back.
// Telegram is faked; replies are written in-process.
describe('Telegram (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  let maxWaits = 2;
  const runs: Promise<unknown>[] = [];
  /** What the fake Telegram was asked to do. */
  const sent: { chatId: string; text: string }[] = [];
  const webhooks: { url: string; secret: string }[] = [];
  let updateId = 1000;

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
      agentId: agents.body[0].id as string,
      otherAgentId: agents.body[1].id as string,
    };
  }

  /** Telegram calling the webhook with a message from `chatId`. */
  const deliver = (
    botRowId: string,
    secret: string,
    chatId: number,
    text: string,
    id = ++updateId,
  ) =>
    http()
      .post(`/telegram/webhook/${botRowId}`)
      .set('x-telegram-bot-api-secret-token', secret)
      .send({
        update_id: id,
        message: {
          message_id: id,
          chat: { id: chatId, type: 'private' },
          from: { id: chatId, first_name: 'Ada', last_name: 'Lovelace' },
          text,
        },
      });

  beforeAll(async () => {
    process.env.TELEGRAM_WEBHOOK_URL = 'https://api.test';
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
      .overrideProvider(TelegramApi)
      .useValue({
        getMe: async (token: string) => {
          const id = Number(token.split(':')[0]);
          if (id === 111111) throw new TelegramError('Unauthorized', 401);
          return { id, username: `bot${id}_bot`, first_name: 'Fern' };
        },
        setWebhook: async (_token: string, url: string, secret: string) => {
          webhooks.push({ url, secret });
          return true;
        },
        deleteWebhook: async () => true,
        getUpdates: async () => [],
        sendMessage: async (_token: string, chatId: string, text: string) => {
          sent.push({ chatId, text });
          return {};
        },
        typing: async () => true,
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
    delete process.env.TELEGRAM_WEBHOOK_URL;
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('connects your bot, pairs your account, and talks to the agent there', async () => {
    const me = await account('telegram');
    const base = `/organisations/${me.orgId}/telegram`;
    const auth = { type: 'bearer' as const };
    const botId = 200000 + Math.floor(Math.random() * 700000);

    // Nothing yet.
    expect((await http().get(base).auth(me.token, auth).expect(200)).text).toBe(
      '',
    );

    // A key that isn't one, and one Telegram turns down.
    await http()
      .put(base)
      .auth(me.token, auth)
      .send({ agentId: me.agentId, token: 'nope', timeZone: 'UTC' })
      .expect(400);
    const refused = await http()
      .put(base)
      .auth(me.token, auth)
      .send({ agentId: me.agentId, token: key(111111), timeZone: 'UTC' })
      .expect(400);
    expect(refused.body.message).toBe(
      "That key didn't work. Copy it again from BotFather.",
    );

    // Connected: Telegram sends its messages to the webhook, with a secret.
    const connected = await http()
      .put(base)
      .auth(me.token, auth)
      .send({
        agentId: me.agentId,
        token: key(botId),
        timeZone: 'Europe/Berlin',
      })
      .expect(200);
    expect(connected.body).toMatchObject({
      botUsername: `bot${botId}_bot`,
      agent: { id: me.agentId },
      paired: false,
      pairedName: null,
    });
    const row = await prisma.telegramBot.findUniqueOrThrow({
      where: { botId: String(botId) },
    });
    expect(row.encryptedToken).not.toContain(key(botId));
    expect(connected.body.pairLink).toBe(
      `https://t.me/bot${botId}_bot?start=${row.pairCode}`,
    );
    expect(webhooks.at(-1)).toEqual({
      url: `https://api.test/telegram/webhook/${row.id}`,
      secret: row.webhookSecret,
    });

    // Only Telegram (with the secret) gets in.
    await deliver(row.id, 'wrong', 42, 'hi').expect(404);

    // Before pairing, and with a wrong code: it's private.
    await deliver(row.id, row.webhookSecret, 42, 'hi').expect(200);
    await deliver(row.id, row.webhookSecret, 42, '/start nope').expect(200);
    expect(sent.splice(0).map((s) => s.text)).toEqual([
      'This is a private agent. Its owner pairs it in Makbots.',
      'This is a private agent. Its owner pairs it in Makbots.',
    ]);

    // Paired with the link's code.
    await deliver(
      row.id,
      row.webhookSecret,
      42,
      `/start ${row.pairCode}`,
    ).expect(200);
    expect(sent.splice(0)).toEqual([
      {
        chatId: '42',
        text: expect.stringMatching(
          /^You're paired\. Anything you send here goes to /,
        ),
      },
    ]);
    const paired = await http().get(base).auth(me.token, auth).expect(200);
    expect(paired.body).toMatchObject({
      paired: true,
      pairedName: 'Ada Lovelace',
      pairLink: null,
    });

    // Anyone else is turned away, and nothing reaches the agent.
    await deliver(row.id, row.webhookSecret, 77, 'let me in').expect(200);
    expect(sent.splice(0)).toEqual([
      {
        chatId: '77',
        text: 'This is a private agent: only its owner can talk to it.',
      },
    ]);

    // A message: the agent answers, back on Telegram, as plain text.
    answers = ['**Two** meetings today.'];
    const id = ++updateId;
    await deliver(row.id, row.webhookSecret, 42, "What's on today?", id).expect(
      200,
    );
    await Promise.allSettled(runs.splice(0));
    expect(sent.splice(0)).toEqual([
      { chatId: '42', text: 'Two meetings today.' },
    ]);
    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: row.conversationId },
    });
    expect(conversation).toMatchObject({
      title: 'Telegram',
      agentId: me.agentId,
    });
    // Read there: not unread in the app.
    expect(conversation.lastReadAt >= conversation.lastMessageAt).toBe(true);

    // Typed in the app, in the same chat: answered there, not on Telegram.
    answers = ['Answered in the app.'];
    await http()
      .post(
        `/organisations/${me.orgId}/agents/${me.agentId}/conversations/${row.conversationId}/messages`,
      )
      .auth(me.token, auth)
      .send({ text: 'And tomorrow?' })
      .expect(202);
    await Promise.allSettled(runs.splice(0));
    expect(sent).toEqual([]);

    // Telegram sending the same update again: handled once.
    await deliver(row.id, row.webhookSecret, 42, "What's on today?", id).expect(
      200,
    );
    await Promise.allSettled(runs.splice(0));
    expect(sent).toEqual([]);
    expect(
      await prisma.message.count({
        where: { conversationId: row.conversationId },
      }),
    ).toBe(4);

    // Something to approve: it says so, with where to approve it (and
    // nothing the agent wrote under the card).
    answers = [
      {
        toolCalls: [
          { id: 'mem-1', name: 'remember', input: { note: 'Likes tea.' } },
        ],
      },
      'Asked to save that.',
    ];
    await deliver(row.id, row.webhookSecret, 42, 'Remember I like tea').expect(
      200,
    );
    await Promise.allSettled(runs.splice(0));
    expect(sent.splice(0)).toEqual([
      {
        chatId: '42',
        text: expect.stringContaining(
          'Waiting for your OK in Makbots:\n• Save to memory: Likes tea.\n',
        ),
      },
    ]);

    // Another agent answers from now on, in a new conversation.
    const switched = await http()
      .patch(base)
      .auth(me.token, auth)
      .send({ agentId: me.otherAgentId })
      .expect(200);
    expect(switched.body.agent.id).toBe(me.otherAgentId);
    expect(switched.body.conversationId).not.toBe(row.conversationId);

    // Disconnected.
    await http().delete(base).auth(me.token, auth).expect(204);
    expect((await http().get(base).auth(me.token, auth).expect(200)).text).toBe(
      '',
    );
    expect(
      await prisma.telegramBot.count({ where: { botId: String(botId) } }),
    ).toBe(0);
  });

  it("won't take a bot someone else has connected", async () => {
    const a = await account('telegram-a');
    const b = await account('telegram-b');
    const botId = 900000 + Math.floor(Math.random() * 90000);
    await http()
      .put(`/organisations/${a.orgId}/telegram`)
      .auth(a.token, { type: 'bearer' })
      .send({ agentId: a.agentId, token: key(botId), timeZone: 'UTC' })
      .expect(200);
    await http()
      .put(`/organisations/${b.orgId}/telegram`)
      .auth(b.token, { type: 'bearer' })
      .send({ agentId: b.agentId, token: key(botId), timeZone: 'UTC' })
      .expect(409);
    // Someone else's agent can't answer your bot.
    await http()
      .put(`/organisations/${a.orgId}/telegram`)
      .auth(a.token, { type: 'bearer' })
      .send({ agentId: b.agentId, token: key(botId), timeZone: 'UTC' })
      .expect(404);
  });
});
