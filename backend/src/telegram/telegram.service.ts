import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { SecretsService } from '../common/secrets/secrets.service.js';
import { ChatService } from '../conversations/chat.service.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { Notifiers } from '../conversations/notifiers.js';
import {
  ReplyOutlets,
  type WrittenTo,
} from '../conversations/reply-outlets.js';
import type { TelegramBot } from '../generated/prisma/client.js';
import { sourceOf } from '../conversations/chat-history.js';
import {
  ApprovalStatus,
  MessageRole,
  MessageStatus,
} from '../generated/prisma/enums.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isTimeZone } from '../schedules/schedule-timing.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import {
  TelegramApi,
  TelegramError,
  type TelegramUpdate,
} from './telegram.api.js';
import { chunks, plainText } from './telegram-text.js';

const AGENT = { select: { id: true, name: true, avatar: true, role: true } };

/** How long one getUpdates call waits for a message. */
const POLL_SECONDS = 25;

/** "fern" → "Fern". */
const nameOf = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * The public URL Telegram calls with messages (TELEGRAM_WEBHOOK_URL, the
 * API's own address, e.g. https://api.example.com). Without one (on a
 * laptop), this process asks Telegram for them instead (long polling).
 */
const webhookBase = () =>
  process.env.TELEGRAM_WEBHOOK_URL?.replace(/\/+$/, '') || null;

/**
 * Talking to an agent on Telegram. The user makes their own bot with
 * BotFather and gives its key here, with the agent that answers. They pair
 * their Telegram account with a one-time link (/start <code>): from then
 * on, what they send the bot goes to the agent, in the bot's own
 * conversation, as if typed in the chat, and the agent's replies come back
 * (ReplyOutlets). Anyone else who finds the bot is told it's private.
 */
@Injectable()
export class TelegramService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TelegramService.name);
  /** Bots this process is asking Telegram for messages (no webhook). */
  private readonly polling = new Set<string>();
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly secrets: SecretsService,
    private readonly api: TelegramApi,
    private readonly conversations: ConversationsService,
    private readonly chat: ChatService,
    private readonly users: UsersService,
    outlets: ReplyOutlets,
    notifiers: Notifiers,
  ) {
    outlets.register((reply) => this.sendOn(reply));
    // Told things outside a reply (a playbook's reports), in the paired chat.
    notifiers.register('telegram', {
      name: 'Telegram',
      ready: async (userId, organisationId) =>
        !!(await this.paired(userId, organisationId)),
      send: async (userId, organisationId, text) => {
        const bot = await this.paired(userId, organisationId);
        if (!bot?.chatId) return;
        const token = this.secrets.decrypt(bot.encryptedToken);
        for (const part of chunks(plainText(text)))
          await this.api.sendMessage(token, bot.chatId, part);
      },
    });
  }

  /** The user's bot in the organisation, once paired with their Telegram. */
  private paired(userId: string, organisationId: string) {
    return this.prisma.telegramBot.findFirst({
      where: { userId, organisationId, chatId: { not: null } },
    });
  }

  // ---------- Setting it up (the Telegram app's page) ----------

  /** The user's bot in the organisation, or null. */
  async status(user: PublicUser, organisationId: string) {
    await this.member(user, organisationId);
    const bot = await this.prisma.telegramBot.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId } },
      include: { agent: AGENT },
    });
    return bot ? this.view(bot) : null;
  }

  /** Connects a bot by its key, answered by `agentId`; a bot already set up is replaced. */
  async connect(
    user: PublicUser,
    organisationId: string,
    dto: { agentId: string; token: string; timeZone: string },
  ) {
    await this.conversations.agentFor(user, organisationId, dto.agentId);
    if (!isTimeZone(dto.timeZone))
      throw new BadRequestException("That time zone isn't one we know.");
    const token = dto.token.trim();
    let info;
    try {
      info = await this.api.getMe(token);
    } catch (error) {
      if (error instanceof TelegramError && error.code !== 0)
        throw new BadRequestException(
          "That key didn't work. Copy it again from BotFather.",
        );
      throw new ServiceUnavailableException(
        "Couldn't reach Telegram. Try again in a moment.",
      );
    }
    const botId = String(info.id);
    const taken = await this.prisma.telegramBot.findUnique({
      where: { botId },
    });
    if (
      taken &&
      !(taken.userId === user.id && taken.organisationId === organisationId)
    )
      throw new ConflictException(
        'That bot is already connected in Makbots. Make another with BotFather, or disconnect it there first.',
      );
    const mine = await this.prisma.telegramBot.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId } },
    });
    if (mine) await this.forget(mine);

    const bot = await this.prisma.telegramBot.create({
      data: {
        organisationId,
        userId: user.id,
        agentId: dto.agentId,
        botId,
        botUsername: info.username,
        encryptedToken: this.secrets.encrypt(token),
        webhookSecret: randomBytes(24).toString('base64url'),
        pairCode: randomBytes(12).toString('base64url'),
        timeZone: dto.timeZone,
      },
      include: { agent: AGENT },
    });
    try {
      await this.listen(bot, token);
    } catch {
      await this.prisma.telegramBot.delete({ where: { id: bot.id } });
      throw new ServiceUnavailableException(
        "Couldn't reach Telegram. Try again in a moment.",
      );
    }
    return this.view(bot);
  }

  /** Another agent answers from now on, in a new conversation. */
  async setAgent(user: PublicUser, organisationId: string, agentId: string) {
    await this.conversations.agentFor(user, organisationId, agentId);
    const bot = await this.mine(user, organisationId);
    if (bot.agentId === agentId) return this.status(user, organisationId);
    const updated = await this.prisma.telegramBot.update({
      where: { id: bot.id },
      data: { agentId, conversationId: randomUUID() },
      include: { agent: AGENT },
    });
    return this.view(updated);
  }

  /** Disconnects it: Telegram stops sending its messages here. The conversation stays. */
  async disconnect(user: PublicUser, organisationId: string) {
    const bot = await this.mine(user, organisationId);
    await this.forget(bot);
  }

  // ---------- Messages from Telegram ----------

  /** A call to the webhook: Telegram's, if it carries the bot's secret. */
  async webhook(
    id: string,
    secret: string | undefined,
    update: TelegramUpdate,
  ) {
    const bot = /^[0-9a-f-]{36}$/i.test(id)
      ? await this.prisma.telegramBot.findUnique({ where: { id } })
      : null;
    if (!bot || !secret || secret !== bot.webhookSecret)
      throw new NotFoundException();
    await this.handle(bot, update);
  }

  /** One update, once: pairing, a message for the agent, or someone else. */
  async handle(bot: TelegramBot, update: TelegramUpdate): Promise<void> {
    // Sent again (a retried webhook, a poll that overlapped): done already.
    const { count } = await this.prisma.telegramBot.updateMany({
      where: { id: bot.id, lastUpdateId: { lt: update.update_id } },
      data: { lastUpdateId: update.update_id },
    });
    const message = update.message;
    if (count === 0 || !message || message.chat.type !== 'private') return;
    const chatId = String(message.chat.id);
    const text = message.text?.trim() ?? '';
    const token = this.secrets.decrypt(bot.encryptedToken);
    const agent = await this.prisma.agent.findUnique({
      where: { id: bot.agentId },
      select: { name: true },
    });
    const name = nameOf(agent?.name ?? 'Your agent');
    const say = (line: string) =>
      this.api.sendMessage(token, chatId, line).catch((error: unknown) => {
        this.logger.warn(`Couldn't answer on Telegram: ${String(error)}`);
      });

    if (!bot.chatId) {
      const code = /^\/start\s+(\S+)/.exec(text)?.[1];
      if (!bot.pairCode || code !== bot.pairCode) {
        await say(`This is a private agent. Its owner pairs it in Makbots.`);
        return;
      }
      const who = [message.from?.first_name, message.from?.last_name]
        .filter(Boolean)
        .join(' ');
      const { count: paired } = await this.prisma.telegramBot.updateMany({
        where: { id: bot.id, chatId: null },
        data: {
          chatId,
          pairedName: who || message.from?.username || null,
          pairCode: null,
        },
      });
      if (paired)
        await say(
          `You're paired. Anything you send here goes to ${name}, and ${name} answers here.`,
        );
      return;
    }
    if (bot.chatId !== chatId) {
      await say(`This is a private agent: only its owner can talk to it.`);
      return;
    }
    if (/^\/start\b/.test(text)) {
      await say(`Hi, it's ${name}. What can I do for you?`);
      return;
    }
    if (!text) {
      await say('I can only read text messages for now.');
      return;
    }

    const user = await this.users.findById(bot.userId);
    if (!user) return;
    void this.api.typing(token, chatId).catch(() => undefined);
    try {
      await this.chat.send(
        user,
        bot.organisationId,
        bot.agentId,
        bot.conversationId,
        text,
        bot.timeZone,
        'telegram',
      );
      // Its chat in the app, named for where it's from.
      await this.prisma.conversation.updateMany({
        where: { id: bot.conversationId },
        data: { title: 'Telegram' },
      });
    } catch (error) {
      await say(
        error instanceof ConflictException
          ? `${name} is still on your last message. Send this again once ${name} has answered.`
          : `Couldn't pass that to ${name}. Try again in a minute.`,
      );
    }
  }

  // ---------- Replies to Telegram ----------

  /** A reply finished in a bot's conversation: sent to the paired chat, with what waits for the user. */
  private async sendOn({ conversationId, messageId }: WrittenTo) {
    const bot = await this.prisma.telegramBot.findUnique({
      where: { conversationId },
      include: { agent: AGENT },
    });
    if (!bot?.chatId) return;
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { parts: true, status: true, metadata: true, createdAt: true },
    });
    if (!message) return;
    // Only an answer to what was sent from Telegram goes there: a message
    // typed in the app (in this same chat) is answered in the app. A
    // follow-up or a teammate's reply answers the same message.
    const question = await this.prisma.message.findFirst({
      where: {
        conversationId,
        role: MessageRole.USER,
        createdAt: { lte: message.createdAt },
      },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    });
    if (sourceOf(question?.metadata) !== 'telegram') return;
    const parts = (Array.isArray(message.parts) ? message.parts : []) as {
      type?: string;
      text?: string;
    }[];
    let text = plainText(
      parts
        .filter((p) => p.type === 'text' && p.text)
        .map((p) => p.text)
        .join('\n\n'),
    );
    if (message.status === MessageStatus.FAILED)
      text = text || "Couldn't finish that reply. Try again.";
    // A teammate's reply (a task handed over) says who it's from.
    const author = (message.metadata as { agentId?: string } | null)?.agentId;
    if (text && author && author !== bot.agentId) {
      const teammate = await this.prisma.agent.findUnique({
        where: { id: author },
        select: { name: true },
      });
      if (teammate) text = `${nameOf(teammate.name)}: ${text}`;
    }
    const asked = await this.prisma.toolApproval.findMany({
      where: { messageId, status: ApprovalStatus.PENDING },
      select: { title: true, detail: true },
      orderBy: { createdAt: 'asc' },
    });
    if (asked.length) {
      const app = process.env.APP_URL ?? 'http://localhost:3001';
      const lines = asked.map((a) => `• ${a.title}: ${a.detail}`);
      text = [
        text,
        `Waiting for your OK in Makbots:\n${lines.join('\n')}\n${app}/agents/${bot.agentId}?c=${conversationId}`,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    if (!text) return;
    const token = this.secrets.decrypt(bot.encryptedToken);
    for (const part of chunks(text))
      await this.api.sendMessage(token, bot.chatId, part);
    // Read on Telegram: not unread in the app.
    await this.prisma.conversation.updateMany({
      where: { id: conversationId },
      data: { lastReadAt: new Date() },
    });
  }

  // ---------- Getting messages: webhook, or polling ----------

  /** Telegram sends its messages to the webhook, or this process asks for them. */
  private async listen(bot: TelegramBot, token: string) {
    const base = webhookBase();
    if (base) {
      await this.api.setWebhook(
        token,
        `${base}/telegram/webhook/${bot.id}`,
        bot.webhookSecret,
      );
      return;
    }
    await this.api.deleteWebhook(token);
    this.poll(bot.id);
  }

  /** Stops listening and deletes it. */
  private async forget(bot: TelegramBot) {
    this.polling.delete(bot.id);
    await this.prisma.telegramBot.delete({ where: { id: bot.id } });
    await this.api
      .deleteWebhook(this.secrets.decrypt(bot.encryptedToken))
      .catch(() => undefined);
  }

  private pollingOn() {
    return (
      !webhookBase() &&
      !process.env.VITEST &&
      process.env.TELEGRAM_POLLING !== 'off'
    );
  }

  async onApplicationBootstrap() {
    if (!this.pollingOn()) return;
    const bots = await this.prisma.telegramBot.findMany({
      select: { id: true },
    });
    for (const bot of bots) this.poll(bot.id);
  }

  onModuleDestroy() {
    this.stopped = true;
  }

  /** Asks Telegram for the bot's messages, over and over, while it's here. */
  private poll(id: string) {
    if (!this.pollingOn() || this.polling.has(id)) return;
    this.polling.add(id);
    void (async () => {
      while (!this.stopped && this.polling.has(id)) {
        const bot = await this.prisma.telegramBot
          .findUnique({ where: { id } })
          .catch(() => null);
        if (!bot) break;
        try {
          const updates = await this.api.getUpdates(
            this.secrets.decrypt(bot.encryptedToken),
            Number(bot.lastUpdateId) + 1,
            POLL_SECONDS,
          );
          for (const update of updates) {
            const current = await this.prisma.telegramBot.findUnique({
              where: { id },
            });
            if (!current) break;
            await this.handle(current, update);
          }
        } catch (error) {
          // A key revoked in BotFather: nothing more to ask for.
          if (error instanceof TelegramError && error.code === 401) {
            this.logger.warn(`Telegram bot ${id}: its key no longer works`);
            break;
          }
          this.logger.warn(`Telegram bot ${id}: ${String(error)}`);
          await new Promise((r) => setTimeout(r, 5_000));
        }
      }
      this.polling.delete(id);
    })();
  }

  // ---------- Helpers ----------

  private async member(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
  }

  private async mine(user: PublicUser, organisationId: string) {
    await this.member(user, organisationId);
    const bot = await this.prisma.telegramBot.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId } },
    });
    if (!bot) throw new NotFoundException("Telegram isn't connected.");
    return bot;
  }

  private view(
    bot: TelegramBot & {
      agent: { id: string; name: string; avatar: string | null; role: string };
    },
  ) {
    return {
      botUsername: bot.botUsername,
      agent: bot.agent,
      /** Paired with the user's Telegram account: the agent answers it. */
      paired: !!bot.chatId,
      pairedName: bot.pairedName,
      /** Until paired: opens the bot in Telegram, ready to press Start. */
      pairLink: bot.pairCode
        ? `https://t.me/${bot.botUsername}?start=${bot.pairCode}`
        : null,
      /** Its chat in the app. */
      conversationId: bot.conversationId,
      connectedAt: bot.createdAt.toISOString(),
    };
  }
}
