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
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { ChatService } from '../../conversations/chat.service.js';
import { sourceOf } from '../../conversations/chat-history.js';
import { ConversationsService } from '../../conversations/conversations.service.js';
import { Notifiers } from '../../conversations/notifiers.js';
import {
  ReplyOutlets,
  type WrittenTo,
} from '../../conversations/reply-outlets.js';
import type { SlackChat } from '../../generated/prisma/client.js';
import {
  ApprovalStatus,
  MessageRole,
  MessageStatus,
} from '../../generated/prisma/enums.js';
import { OrganisationPolicy } from '../../organisations/organisation.policy.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isTimeZone } from '../../schedules/schedule-timing.js';
import { UsersService, type PublicUser } from '../../users/users.service.js';
import { chunks } from '../../telegram/telegram-text.js';
import { ConnectionsService } from '../connections/connections.service.js';
import { Slack, SlackError } from './slack.client.js';
import { slackText } from './slack-text.js';

const AGENT = { select: { id: true, name: true, avatar: true, role: true } };

/** Slack's limit for one message's text is 40,000; long ones read badly. */
const MAX = 3_500;
/** Events Slack may send twice are remembered this long. */
const SEEN_MS = 10 * 60_000;

/** "fern" → "Fern". */
const nameOf = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** A pairing code people can type: 8 letters and digits, no look-alikes. */
const pairCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join('');
};

/** An event we act on (a direct message to the app, or an @mention of it). */
export interface SlackEvent {
  type: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  text?: string;
  channel?: string;
  channel_type?: string;
  ts?: string;
  thread_ts?: string;
}

/** What Socket Mode sends (https://api.slack.com/apis/socket-mode). */
interface SocketMessage {
  type: string;
  envelope_id?: string;
  payload?: { event_id?: string; event?: SlackEvent };
}

/**
 * Talking to an agent in Slack, through the user's own Slack app. They make
 * it from the manifest makbots gives and paste its two keys here (the bot
 * token, and the app-level token for Socket Mode), with the agent that
 * answers; makbots never holds a Slack app of its own. They pair their own
 * Slack account by sending the app a one-time code: from then on, what they
 * send it (a direct message, or an @mention in a channel) goes to the agent,
 * in its own conversation, and the replies come back where they wrote
 * (ReplyOutlets). Anyone else is told it's private.
 */
@Injectable()
export class SlackChatService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SlackChatService.name);
  /** Each chat's open Socket Mode connection, while this process listens. */
  private readonly sockets = new Map<string, WebSocket>();
  /** Events handled lately (Slack sends again what wasn't acknowledged in time). */
  private readonly seen = new Map<string, number>();
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly secrets: SecretsService,
    private readonly conversations: ConversationsService,
    private readonly connections: ConnectionsService,
    private readonly chat: ChatService,
    private readonly users: UsersService,
    private readonly slack: Slack,
    outlets: ReplyOutlets,
    notifiers: Notifiers,
  ) {
    outlets.register((reply) => this.sendOn(reply));
    // Told things outside a reply (a playbook's reports): a direct message
    // from the app to the paired account.
    notifiers.register('slack', {
      name: 'Slack',
      ready: async (userId, organisationId) =>
        !!(await this.paired(userId, organisationId)),
      send: async (userId, organisationId, text) => {
        const chat = await this.paired(userId, organisationId);
        if (!chat?.pairedUserId) return;
        const token = await this.connections.accessToken(userId, 'slack');
        for (const part of chunks(slackText(text), MAX))
          await this.slack.send(token, chat.pairedUserId, part);
      },
    });
  }

  /** The user's Slack app in the organisation, once paired with their account. */
  private paired(userId: string, organisationId: string) {
    return this.prisma.slackChat.findFirst({
      where: { userId, organisationId, pairedUserId: { not: null } },
    });
  }

  // ---------- Setting it up (the Slack app's page) ----------

  /** The user's Slack app, or null. */
  async status(user: PublicUser, organisationId: string) {
    await this.member(user, organisationId);
    const chat = await this.prisma.slackChat.findUnique({
      where: { userId: user.id },
      include: { agent: AGENT },
    });
    if (!chat) return null;
    const connection = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId: user.id, provider: 'slack' } },
      select: { accountEmail: true, externalId: true },
    });
    return {
      workspace: connection?.accountEmail ?? 'Slack',
      botName: chat.botName,
      agent: chat.agent,
      /** It answers in another of the user's organisations. */
      elsewhere: chat.organisationId !== organisationId,
      /** Paired with the user's own Slack account: the agent answers it. */
      paired: !!chat.pairedUserId,
      pairedName: chat.pairedName,
      /** Until paired: what to send the app from their own account. */
      pairCode: chat.pairCode,
      /** Opens the app's direct messages in Slack. */
      openLink: `https://slack.com/app_redirect?app=${chat.appId}${connection?.externalId ? `&team=${connection.externalId}` : ''}`,
      conversationId: chat.conversationId,
      connectedAt: chat.createdAt.toISOString(),
    };
  }

  /**
   * Connects the user's own Slack app by its two keys, answered by
   * `agentId`: both are checked with Slack first. An app already connected
   * is replaced (to pair again).
   */
  async connect(
    user: PublicUser,
    organisationId: string,
    dto: {
      agentId: string;
      botToken: string;
      appToken: string;
      timeZone: string;
    },
  ) {
    await this.conversations.agentFor(user, organisationId, dto.agentId);
    if (!isTimeZone(dto.timeZone))
      throw new BadRequestException("That time zone isn't one we know.");
    const botToken = dto.botToken.trim();
    const appToken = dto.appToken.trim();
    const who = await this.check(() =>
      this.slack.api<{
        team_id: string;
        team: string;
        user_id: string;
        user: string;
        bot_id: string;
      }>(botToken, 'auth.test', {}),
    );
    if (!who.bot_id)
      throw new BadRequestException(
        'That bot key is a person\'s token. Copy the one that starts with xoxb- ("Bot User OAuth Token").',
      );
    // The connection key must open a socket for this same app.
    await this.check(
      () => this.slack.api(appToken, 'apps.connections.open', {}),
      'connection',
    );
    // The app's id is in its connection key (xapp-1-A…-…); asking Slack
    // needs users:read, which an app made elsewhere may not have.
    const appId =
      /^xapp-\d+-(A[A-Z0-9]+)-/.exec(appToken)?.[1] ??
      (
        await this.check(() =>
          this.slack.api<{ bot: { app_id: string } }>(botToken, 'bots.info', {
            bot: who.bot_id,
          }),
        )
      ).bot.app_id;

    const settings = {
      teamId: who.team_id,
      teamName: who.team,
      botUserId: who.user_id,
      appId,
    };
    const connection = {
      accountEmail: who.team,
      scopes: [],
      encryptedRefreshToken: null,
      encryptedAccessToken: this.secrets.encrypt(botToken),
      accessTokenExpiresAt: null,
      externalId: who.team_id,
      settings,
    };
    await this.prisma.connection.upsert({
      where: { userId_provider: { userId: user.id, provider: 'slack' } },
      create: { userId: user.id, provider: 'slack', ...connection },
      update: connection,
    });
    const chat = {
      organisationId,
      agentId: dto.agentId,
      encryptedAppToken: this.secrets.encrypt(appToken),
      appId,
      botUserId: who.user_id,
      botName: who.user,
      pairCode: pairCode(),
      pairedUserId: null,
      pairedName: null,
      timeZone: dto.timeZone,
      replyChannel: null,
      replyThread: null,
    };
    const saved = await this.prisma.slackChat.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...chat },
      update: { ...chat, conversationId: randomUUID() },
    });
    this.close(saved.id);
    this.listen(saved.id);
    return this.status(user, organisationId);
  }

  /** Another agent answers from now on, in a new conversation. */
  async setAgent(user: PublicUser, organisationId: string, agentId: string) {
    await this.conversations.agentFor(user, organisationId, agentId);
    const chat = await this.mine(user, organisationId);
    if (chat.agentId !== agentId || chat.organisationId !== organisationId)
      await this.prisma.slackChat.update({
        where: { id: chat.id },
        data: {
          organisationId,
          agentId,
          conversationId: randomUUID(),
          replyChannel: null,
          replyThread: null,
        },
      });
    return this.status(user, organisationId);
  }

  /** Forgets the app's keys: makbots stops listening. The app stays theirs in Slack. */
  async disconnect(user: PublicUser, organisationId: string) {
    const chat = await this.mine(user, organisationId);
    this.close(chat.id);
    await this.connections.disconnect(user.id, 'slack');
  }

  // ---------- Messages from Slack ----------

  /** A direct message to the app, or an @mention of it: pairing, the agent, or someone else. */
  async handle(chatId: string, event: SlackEvent): Promise<void> {
    const direct = event.type === 'message' && event.channel_type === 'im';
    const mention = event.type === 'app_mention';
    // Edits, joins, and messages from bots (the app's own replies too).
    if ((!direct && !mention) || event.subtype || event.bot_id) return;
    if (!event.user || !event.channel || !event.ts) return;
    const chat = await this.prisma.slackChat.findUnique({
      where: { id: chatId },
      include: { agent: AGENT },
    });
    if (!chat) {
      this.close(chatId);
      return;
    }
    if (event.user === chat.botUserId) return;
    // Replies in the thread it was asked in (a mention), or the DM.
    const thread = mention ? (event.thread_ts ?? event.ts) : event.thread_ts;
    const say = async (line: string) => {
      try {
        const token = await this.connections.accessToken(chat.userId, 'slack');
        await this.slack.send(token, event.channel!, line, thread);
      } catch (error) {
        this.logger.warn(`Couldn't answer in Slack: ${String(error)}`);
      }
    };
    const text = (event.text ?? '')
      .replaceAll(`<@${chat.botUserId}>`, '')
      .trim();
    const name = nameOf(chat.agent.name);

    if (!chat.pairedUserId) {
      const code = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!direct || !chat.pairCode || !code.includes(chat.pairCode)) {
        await say('This is a private agent. Its owner pairs it in Makbots.');
        return;
      }
      const pairedName = await this.personName(chat.userId, event.user);
      const { count } = await this.prisma.slackChat.updateMany({
        where: { id: chat.id, pairedUserId: null },
        data: { pairedUserId: event.user, pairedName, pairCode: null },
      });
      if (count)
        await say(
          `You're paired. Anything you send here, or @mention me with, goes to ${name}, and ${name} answers here.`,
        );
      return;
    }
    if (event.user !== chat.pairedUserId) {
      await say('This is a private agent: only its owner can talk to it.');
      return;
    }
    if (!text) {
      await say(`Hi, it's ${name}. What can I do for you?`);
      return;
    }
    const user = await this.users.findById(chat.userId);
    if (!user) return;
    await this.prisma.slackChat.update({
      where: { id: chat.id },
      data: { replyChannel: event.channel, replyThread: thread ?? null },
    });
    try {
      await this.chat.send(
        user,
        chat.organisationId,
        chat.agentId,
        chat.conversationId,
        text,
        chat.timeZone,
        'slack',
      );
      // Its chat in the app, named for where it's from.
      await this.prisma.conversation.updateMany({
        where: { id: chat.conversationId },
        data: { title: 'Slack' },
      });
    } catch (error) {
      await say(
        error instanceof ConflictException
          ? `${name} is still on your last message. Send this again once ${name} has answered.`
          : `Couldn't pass that to ${name}. Try again in a minute.`,
      );
    }
  }

  // ---------- Replies to Slack ----------

  /** A reply finished in a Slack chat's conversation: posted where the user wrote, with what waits for them. */
  private async sendOn({ conversationId, messageId }: WrittenTo) {
    const chat = await this.prisma.slackChat.findUnique({
      where: { conversationId },
    });
    if (!chat?.replyChannel) return;
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { parts: true, status: true, metadata: true, createdAt: true },
    });
    if (!message) return;
    // Only an answer to what was sent from Slack goes there.
    const question = await this.prisma.message.findFirst({
      where: {
        conversationId,
        role: MessageRole.USER,
        createdAt: { lte: message.createdAt },
      },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    });
    if (sourceOf(question?.metadata) !== 'slack') return;
    const parts = (Array.isArray(message.parts) ? message.parts : []) as {
      type?: string;
      text?: string;
    }[];
    let text = parts
      .filter((p) => p.type === 'text' && p.text)
      .map((p) => p.text)
      .join('\n\n')
      .trim();
    if (message.status === MessageStatus.FAILED)
      text = text || "Couldn't finish that reply. Try again.";
    // A teammate's reply (a task handed over) says who it's from.
    const author = (message.metadata as { agentId?: string } | null)?.agentId;
    if (text && author && author !== chat.agentId) {
      const teammate = await this.prisma.agent.findUnique({
        where: { id: author },
        select: { name: true },
      });
      if (teammate) text = `**${nameOf(teammate.name)}:** ${text}`;
    }
    const asked = await this.prisma.toolApproval.findMany({
      where: { messageId, status: ApprovalStatus.PENDING },
      select: { title: true, detail: true },
      orderBy: { createdAt: 'asc' },
    });
    if (asked.length) {
      const app = process.env.APP_URL ?? 'http://localhost:3001';
      const lines = asked.map((a) => `- ${a.title}: ${a.detail}`);
      text = [
        text,
        `Waiting for your OK in Makbots:\n${lines.join('\n')}\n[Open it](${app}/agents/${chat.agentId}?c=${conversationId})`,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    if (!text) return;
    try {
      const token = await this.connections.accessToken(chat.userId, 'slack');
      for (const part of chunks(slackText(text), MAX))
        await this.slack.send(token, chat.replyChannel, part, chat.replyThread);
    } catch (error) {
      this.logger.warn(`Couldn't post a reply in Slack: ${String(error)}`);
      return;
    }
    // Read in Slack: not unread in the app.
    await this.prisma.conversation.updateMany({
      where: { id: conversationId },
      data: { lastReadAt: new Date() },
    });
  }

  // ---------- Getting messages: Socket Mode ----------

  private socketsOn() {
    return !process.env.VITEST && process.env.SLACK_SOCKETS !== 'off';
  }

  async onApplicationBootstrap() {
    if (!this.socketsOn()) return;
    const chats = await this.prisma.slackChat.findMany({
      select: { id: true },
    });
    for (const chat of chats) this.listen(chat.id);
  }

  onModuleDestroy() {
    this.stopped = true;
    for (const id of this.sockets.keys()) this.close(id);
  }

  /**
   * Opens the app's Socket Mode connection and keeps it open: each event is
   * acknowledged at once (Slack wants it within 3 seconds), then handled.
   * Slack closes it now and then; it's opened again.
   */
  private listen(chatId: string) {
    if (!this.socketsOn() || this.stopped || this.sockets.has(chatId)) return;
    const again = (ms: number) =>
      setTimeout(() => this.listen(chatId), ms).unref();
    void (async () => {
      const chat: SlackChat | null = await this.prisma.slackChat
        .findUnique({ where: { id: chatId } })
        .catch(() => null);
      if (!chat || this.stopped || this.sockets.has(chatId)) return;
      let url: string;
      try {
        url = (
          await this.slack.api<{ url: string }>(
            this.secrets.decrypt(chat.encryptedAppToken),
            'apps.connections.open',
            {},
          )
        ).url;
      } catch (error) {
        // A key revoked in Slack: nothing more to listen to.
        if (
          error instanceof SlackError &&
          ['invalid_auth', 'not_authed', 'token_revoked'].includes(error.code)
        ) {
          this.logger.warn(
            `Slack app ${chatId}: its connection key no longer works`,
          );
          return;
        }
        this.logger.warn(`Slack app ${chatId}: ${String(error)}`);
        again(10_000);
        return;
      }
      const socket = new WebSocket(url);
      this.sockets.set(chatId, socket);
      socket.addEventListener('message', (frame) => {
        let message: SocketMessage;
        try {
          message = JSON.parse(String(frame.data)) as SocketMessage;
        } catch {
          return;
        }
        if (message.envelope_id)
          socket.send(JSON.stringify({ envelope_id: message.envelope_id }));
        if (message.type === 'disconnect') socket.close();
        const event = message.payload?.event;
        if (message.type !== 'events_api' || !event) return;
        const id = message.payload?.event_id;
        if (id && !this.firstTime(id)) return;
        void this.handle(chatId, event).catch((error: unknown) =>
          this.logger.warn(`Slack event failed: ${String(error)}`),
        );
      });
      socket.addEventListener('close', () => {
        if (this.sockets.get(chatId) !== socket) return;
        this.sockets.delete(chatId);
        if (!this.stopped) again(1_000);
      });
      socket.addEventListener('error', () => socket.close());
    })();
  }

  /** Stops listening for a chat (disconnected, or replaced). */
  private close(chatId: string) {
    const socket = this.sockets.get(chatId);
    this.sockets.delete(chatId);
    socket?.close();
  }

  // ---------- Helpers ----------

  /** A Slack call while connecting, its failure said so the user can fix it. */
  private async check<T>(
    call: () => Promise<T>,
    key: 'bot' | 'connection' = 'bot',
  ): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof SlackError))
        throw new ServiceUnavailableException(
          "Couldn't reach Slack. Try again in a moment.",
        );
      if (key === 'connection')
        throw new BadRequestException(
          error.code === 'not_allowed_token_type' ||
            error.code === 'invalid_auth'
            ? 'That connection key didn\'t work. Copy the one that starts with xapp- ("App-Level Token", with connections:write).'
            : error.code === 'missing_scope'
              ? 'That connection key needs connections:write. Generate it again with that scope.'
              : `Slack refused the connection key (${error.code}). Check Socket Mode is on in the app's settings.`,
        );
      throw new BadRequestException(
        error.code === 'missing_scope'
          ? `The bot key is missing ${error.needed ? `the ${error.needed} permission` : 'a permission'}. In your Slack app's settings, add it under "OAuth & Permissions" › "Bot Token Scopes" (or paste Makbots' setup file under "App Manifest"), then reinstall the app and copy its new bot key.`
          : 'That bot key didn\'t work. Copy the one that starts with xoxb- ("Bot User OAuth Token").',
      );
    }
  }

  /** A Slack member's name, as people read it. */
  private async personName(userId: string, member: string) {
    try {
      const token = await this.connections.accessToken(userId, 'slack');
      const { user } = await this.slack.api<{
        user: {
          name: string;
          real_name?: string;
          profile?: { display_name?: string };
        };
      }>(token, 'users.info', { user: member });
      return user.profile?.display_name || user.real_name || user.name;
    } catch {
      return null;
    }
  }

  private firstTime(eventId: string): boolean {
    const now = Date.now();
    for (const [id, at] of this.seen)
      if (now - at > SEEN_MS) this.seen.delete(id);
    if (this.seen.has(eventId)) return false;
    this.seen.set(eventId, now);
    return true;
  }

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
    const chat = await this.prisma.slackChat.findUnique({
      where: { userId: user.id },
    });
    if (!chat) throw new NotFoundException("Slack isn't connected.");
    return chat;
  }
}
