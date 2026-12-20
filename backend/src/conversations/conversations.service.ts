import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { Prisma } from '../generated/prisma/client.js';
import { mentionsIn, whoAnswersNext } from '../team-chat/mentions.js';
import { outputOf } from '../tools/approvals.service.js';
import {
  ApprovalStatus,
  type AiProvider,
  MessageRole,
  MessageStatus,
} from '../generated/prisma/enums.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type PublicUser, publicUserSelect } from '../users/users.service.js';
import {
  type ChatMessage,
  type Handoff,
  type MessageSource,
  actingOf,
  estimateTokens,
  fitHistory,
  readable,
  titleFrom,
  toChatMessage,
  writerOf,
} from './chat-history.js';

/** How long one reply may hold a conversation before another send may take over (a crashed run's lock lapses). */
const ANSWER_LOCK_MS = 15 * 60_000;
/**
 * Longer than a run can live (it waits for approvals up to 3 days): a
 * conversation marked running for longer is a run that died unannounced.
 */
const RUN_STALE_MS = 4 * 24 * 60 * 60 * 1000;
/** History sent to the model, in estimated tokens; older messages are left out. */
const HISTORY_BUDGET = 60_000;
/** Most messages read for the history or the thread. */
const MAX_MESSAGES = 500;
/**
 * In a team chat, how many times agents may tag each other in, per message
 * from the user: at least this, or once per member (so @all works).
 */
const AGENT_TAGS_MIN = 3;
/** In a running trading session's chat: its crew hands work back and forth (bounded, each a model call). */
const SESSION_AGENT_TAGS = 10;

/** An agent as a reply needs it. */
const AGENT_FIELDS = {
  id: true,
  name: true,
  role: true,
  instructions: true,
  memory: true,
  tools: true,
  organisation: { select: { name: true, about: true } },
} satisfies Prisma.AgentSelect;

const MESSAGE_FIELDS = {
  id: true,
  role: true,
  parts: true,
  metadata: true,
  tokenEstimate: true,
  status: true,
  error: true,
  createdAt: true,
} satisfies Prisma.MessageSelect;

/** A turn just started: the user's message, and the empty reply the background run will write. */
export interface StartedTurn {
  conversationId: string;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}

/** How a reply ended. */
export interface FinishedReply {
  status: 'DONE' | 'STOPPED' | 'FAILED';
  parts: unknown[];
  error?: string;
  provider?: AiProvider;
  model?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
  };
  finishReason?: string;
}

/**
 * A user's conversations with an organisation's agents: private to that user,
 * one reply at a time each. Every query is scoped by organisation, agent and
 * user, so someone else's conversation is simply not found. Replies are
 * written by a background run (AgentReplyService); this saves what it writes.
 */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  /** Membership of the organisation, and the agent in it. */
  async agentFor(user: PublicUser, organisationId: string, agentId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organisationId },
      select: { id: true, name: true },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    return agent;
  }

  /** The user's conversations with the agent, latest first. */
  async list(user: PublicUser, organisationId: string, agentId: string) {
    await this.agentFor(user, organisationId, agentId);
    const rows = await this.prisma.conversation.findMany({
      where: {
        organisationId,
        agentId,
        userId: user.id,
        messages: { some: {} },
        // The team chat is listed on its own, not as its lead's.
        teamChat: null,
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
      select: {
        id: true,
        title: true,
        lastMessageAt: true,
        createdAt: true,
        lastReadAt: true,
        answeringUntil: true,
      },
    });
    // Unread as the sidebar's badge counts it: a reply finished since the user last saw it.
    return rows.map(({ lastReadAt, answeringUntil, ...c }) => ({
      ...c,
      unread: !answeringUntil && c.lastMessageAt > lastReadAt,
    }));
  }

  /** One conversation and its messages, oldest first (a reply being written included, as far as it's got). */
  async findOne(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ) {
    await this.agentFor(user, organisationId, agentId);
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organisationId, agentId, userId: user.id },
      select: {
        id: true,
        title: true,
        lastMessageAt: true,
        createdAt: true,
        runningSince: true,
        messages: {
          orderBy: { seq: 'desc' },
          take: MAX_MESSAGES,
          select: MESSAGE_FIELDS,
        },
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    const messages = await this.withDecisions(conversation.messages.reverse());
    const { runningSince, ...rest } = conversation;
    return {
      ...rest,
      /** A run is going: the chat is running, and takes no new message. */
      running: isRunning(runningSince),
      messages: messages.map(toChatMessage),
    };
  }

  /**
   * A card still saved as waiting shows what was actually decided: a
   * decision made while the reply was being written reaches the saved
   * reply only once the run settles it, so until then (or if a run gave
   * up) the approval itself is the truth.
   */
  private async withDecisions<T extends { id: string; parts: unknown }>(
    rows: T[],
  ): Promise<T[]> {
    const decided = await this.prisma.toolApproval.findMany({
      where: {
        messageId: { in: rows.map((r) => r.id) },
        status: { not: ApprovalStatus.PENDING },
      },
    });
    if (!decided.length) return rows;
    const byId = new Map(decided.map((a) => [a.id, a]));
    return rows.map((row) => {
      if (!Array.isArray(row.parts)) return row;
      let changed = false;
      const parts = (row.parts as Record<string, unknown>[]).map((part) => {
        const output = part.output as
          { approvalId?: unknown; status?: unknown } | undefined;
        const approval =
          output?.status === 'pending' && typeof output.approvalId === 'string'
            ? byId.get(output.approvalId)
            : undefined;
        if (!approval) return part;
        changed = true;
        return { ...part, output: outputOf(approval) };
      });
      return changed ? { ...row, parts } : row;
    });
  }

  /** The user's own conversation, or 404. */
  async owned(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ) {
    await this.agentFor(user, organisationId, agentId);
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organisationId, agentId, userId: user.id },
      select: { id: true },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  /**
   * The user has the chat open and in view: nothing in it is unread. For an
   * agent's own chat that's every one of its conversations with the user
   * (the sidebar's badge counts them all, so one left unread would keep it);
   * for a group chat, just that one. Returns the ids marked.
   */
  async markRead(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ) {
    await this.agentFor(user, organisationId, agentId);
    const mine = { organisationId, agentId, userId: user.id };
    const open = await this.prisma.conversation.findFirst({
      where: { ...mine, id: conversationId },
      select: { teamChat: { select: { id: true } } },
    });
    if (!open) throw new NotFoundException('Conversation not found');
    const now = new Date();
    const unseen = open.teamChat
      ? []
      : await this.prisma.conversation.findMany({
          where: {
            ...mine,
            teamChat: null,
            id: { not: conversationId },
            lastMessageAt: { gt: this.prisma.conversation.fields.lastReadAt },
          },
          select: { id: true },
        });
    const ids = [conversationId, ...unseen.map((c) => c.id)];
    await this.prisma.conversation.updateMany({
      where: { ...mine, id: { in: ids } },
      data: { lastReadAt: now },
    });
    return ids;
  }

  async delete(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ) {
    await this.agentFor(user, organisationId, agentId);
    const { count } = await this.prisma.conversation.deleteMany({
      where: { id: conversationId, organisationId, agentId, userId: user.id },
    });
    if (count === 0) throw new NotFoundException('Conversation not found');
  }

  /**
   * Saves the user's message and an empty reply for the background run to
   * write, taking the conversation for that reply. The first message of a new
   * id creates the conversation (the browser picks the id). 409 while another
   * reply is being written; 404 for an id that is someone else's.
   */
  async startTurn(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
    text: string,
    /** Sent from outside the app (Telegram, Slack): the reply goes back there. */
    via?: MessageSource,
  ): Promise<StartedTurn> {
    const until = new Date(Date.now() + ANSWER_LOCK_MS);
    const parts = [{ type: 'text', text }];
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.conversation.findUnique({
          where: { id: conversationId },
          select: { userId: true, agentId: true, organisationId: true },
        });
        if (!existing) {
          await tx.conversation.create({
            data: {
              id: conversationId,
              organisationId,
              agentId,
              userId: user.id,
              title: titleFrom(text),
              answeringUntil: until,
              runningSince: new Date(),
            },
          });
        } else {
          if (
            existing.userId !== user.id ||
            existing.agentId !== agentId ||
            existing.organisationId !== organisationId
          ) {
            throw new NotFoundException('Conversation not found');
          }
          await this.claim(tx, conversationId, until);
          // What it's waiting for, if it's the user's answer; else just busy.
          await this.notWaiting(tx, conversationId);
          await this.notRunning(tx, conversationId);
        }
        // A team chat: the members the message names with @ answer it, in
        // turn (the first one now); naming no one, the lead does.
        const team = await tx.teamChat.findUnique({
          where: { conversationId },
          select: { agentIds: true },
        });
        const mentions = team
          ? mentionsIn(
              text,
              // In the chat's order (the agents'), for "@all".
              (
                await tx.agent.findMany({
                  where: { id: { in: team.agentIds }, organisationId },
                  select: { id: true, name: true },
                })
              ).sort(
                (a, b) =>
                  team.agentIds.indexOf(a.id) - team.agentIds.indexOf(b.id),
              ),
            )
          : [];
        const userRow = await tx.message.create({
          data: {
            conversationId,
            role: MessageRole.USER,
            parts,
            ...((via || mentions.length > 0) && {
              metadata: {
                ...(via && { via }),
                ...(mentions.length > 0 && { mentions }),
              },
            }),
            tokenEstimate: estimateTokens(parts),
          },
          select: MESSAGE_FIELDS,
        });
        const replyRow = await tx.message.create({
          data: {
            conversationId,
            role: MessageRole.ASSISTANT,
            parts: [],
            status: MessageStatus.STREAMING,
            ...(mentions[0] &&
              mentions[0] !== agentId && {
                metadata: { agentId: mentions[0] },
              }),
          },
          select: MESSAGE_FIELDS,
        });
        // Sending is seeing it: what came before isn't unread. And a run starts.
        const now = new Date();
        await tx.conversation.update({
          where: { id: conversationId },
          data: { lastMessageAt: now, lastReadAt: now, runningSince: now },
        });
        return {
          conversationId,
          userMessage: toChatMessage(userRow),
          assistantMessage: toChatMessage(replyRow),
        };
      });
    } catch (error) {
      // Two first messages at once: the other one created it.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Still answering your last message.');
      }
      throw error;
    }
  }

  /**
   * Writes a failed or stopped reply again: the conversation's last message,
   * emptied and back to STREAMING, for a new background run.
   */
  async retryTurn(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
    messageId: string,
  ): Promise<ChatMessage> {
    await this.owned(user, organisationId, agentId, conversationId);
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.message.findFirst({
        where: { conversationId },
        orderBy: { seq: 'desc' },
        select: { id: true, role: true, status: true },
      });
      if (
        last?.id !== messageId ||
        last.role !== MessageRole.ASSISTANT ||
        (last.status !== MessageStatus.FAILED &&
          last.status !== MessageStatus.STOPPED)
      ) {
        throw new ConflictException('Only the last reply can be tried again.');
      }
      await this.claim(
        tx,
        conversationId,
        new Date(Date.now() + ANSWER_LOCK_MS),
      );
      await this.notRunning(tx, conversationId);
      await tx.conversation.update({
        where: { id: conversationId },
        data: { runningSince: new Date() },
      });
      const row = await tx.message.update({
        where: { id: messageId },
        data: {
          parts: [],
          status: MessageStatus.STREAMING,
          error: null,
          stopRequestedAt: null,
          tokenEstimate: 0,
        },
        select: MESSAGE_FIELDS,
      });
      return toChatMessage(row);
    });
  }

  /** Asks the run writing the conversation's reply to stop; it marks the reply STOPPED. */
  async requestStop(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ): Promise<{ writing: string[]; asked: string[]; idle: boolean }> {
    await this.owned(user, organisationId, agentId, conversationId);
    const writing = await this.prisma.message.findMany({
      where: { conversationId, status: MessageStatus.STREAMING },
      select: { id: true },
    });
    await this.prisma.message.updateMany({
      where: { id: { in: writing.map((m) => m.id) } },
      data: { stopRequestedAt: new Date() },
    });
    // Waiting for the user's answer: stopping lets the requests go, and the
    // run (told by the caller) ends with no follow-up.
    const asked = await this.prisma.toolApproval.findMany({
      where: { conversationId, status: ApprovalStatus.PENDING },
      select: { messageId: true },
      distinct: ['messageId'],
    });
    await this.prisma.toolApproval.updateMany({
      where: { conversationId, status: ApprovalStatus.PENDING },
      data: { status: ApprovalStatus.EXPIRED },
    });
    // Nothing is being written, asked or done: a mark left by a run that
    // died goes, so the chat is never stuck running.
    const acting = await this.prisma.message.count({
      where: { conversationId, metadata: { path: ['acting'], equals: true } },
    });
    const idle = writing.length === 0 && asked.length === 0 && acting === 0;
    if (idle) await this.endRun(conversationId);
    return {
      writing: writing.map((m) => m.id),
      asked: asked.map((a) => a.messageId),
      idle,
    };
  }

  /**
   * Ends a reply the user stopped whose writer didn't (its process is gone,
   * or it's stuck in a long tool): stopped, with what was saved of it. Null
   * if it had already finished.
   */
  async forceStop(messageId: string): Promise<ChatMessage | null> {
    const { count } = await this.prisma.message.updateMany({
      where: {
        id: messageId,
        status: MessageStatus.STREAMING,
        stopRequestedAt: { not: null },
      },
      data: { status: MessageStatus.STOPPED },
    });
    if (!count) return null;
    return toChatMessage(
      await this.prisma.message.findUniqueOrThrow({
        where: { id: messageId },
        select: MESSAGE_FIELDS,
      }),
    );
  }

  /** The run is over (its last step, or given up): the chat isn't running any more. */
  async endRun(conversationId: string): Promise<void> {
    await this.prisma.conversation.updateMany({
      where: { id: conversationId },
      data: { runningSince: null },
    });
  }

  /** What the run needs to write a reply: who it's for, and the history before it. Null if it's not waiting to be written. */
  async forReply(messageId: string) {
    const reply = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: {
        status: true,
        stopRequestedAt: true,
        metadata: true,
        conversation: {
          select: {
            id: true,
            organisationId: true,
            userId: true,
            agent: { select: AGENT_FIELDS },
            user: { select: publicUserSelect },
            teamChat: { select: { name: true, agentIds: true } },
          },
        },
      },
    });
    if (!reply || reply.status !== MessageStatus.STREAMING) return null;
    const { conversation } = reply;
    const writer = writerOf(reply.metadata);
    // A teammate handed this reply (or following up on its own): it writes, not the conversation's agent.
    const agent =
      (writer.agentId &&
        (await this.prisma.agent.findFirst({
          where: {
            id: writer.agentId,
            organisationId: conversation.organisationId,
          },
          select: AGENT_FIELDS,
        }))) ||
      conversation.agent;
    const [rows, teammates] = await Promise.all([
      this.prisma.message.findMany({
        where: { conversationId: conversation.id, id: { not: messageId } },
        orderBy: { seq: 'desc' },
        take: MAX_MESSAGES,
        select: MESSAGE_FIELDS,
      }),
      this.prisma.agent.findMany({
        where: {
          organisationId: conversation.organisationId,
          id: { not: agent.id },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, role: true },
      }),
    ]);
    const { teamChat, ...rest } = conversation;
    const memberOf = (id: string) =>
      id === agent.id ? agent : teammates.find((t) => t.id === id);
    const nameOfAgent = (id: string) => memberOf(id)?.name;
    return {
      ...rest,
      agent,
      /** A team chat: its name, its members (by name) and its lead. */
      group: teamChat && {
        name: teamChat.name,
        members: teamChat.agentIds.flatMap((id) => {
          const member = memberOf(id);
          return member ? [{ name: member.name, role: member.role }] : [];
        }),
        lead: nameOfAgent(conversation.agent.id) ?? conversation.agent.name,
      },
      /** The conversation's own agent (the writer, unless a teammate was handed this reply). */
      ownerAgentId: conversation.agent.id,
      teammates,
      stopRequested: reply.stopRequestedAt !== null,
      /** A follow-up after approvals: the reply that asked for them. */
      followUpOf: followUpOf(reply.metadata),
      /** The task this reply was handed, if a teammate handed it over. */
      handoff: writer.handoff ?? null,
      history: fitHistory(rows.filter(readable), HISTORY_BUDGET).map(
        toChatMessage,
      ),
    };
  }

  /** Saves a reply as far as it's got. Returns whether the user has asked it to stop. */
  async savePartial(messageId: string, parts: unknown[]): Promise<boolean> {
    const row = await this.prisma.message.update({
      where: { id: messageId },
      data: { parts: parts as Prisma.InputJsonValue },
      select: { stopRequestedAt: true },
    });
    return row.stopRequestedAt !== null;
  }

  /** Has the user asked this reply to stop? */
  async stopRequested(messageId: string): Promise<boolean> {
    const row = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { stopRequestedAt: true },
    });
    return !!row?.stopRequestedAt;
  }

  /**
   * Finishes a reply and frees the conversation for the next message. Only
   * a reply still being written: one Stop already ended (forceStop, its
   * writer stuck or gone) stays as it was, and is returned so.
   */
  async finishReply(
    conversationId: string,
    messageId: string,
    reply: FinishedReply,
  ): Promise<ChatMessage> {
    // Only while it's being written: a reply Stop already ended (forceStop) is kept as it was.
    await this.prisma.$transaction([
      this.prisma.message.updateMany({
        where: { id: messageId, status: MessageStatus.STREAMING },
        data: {
          status: reply.status,
          parts: reply.parts as Prisma.InputJsonValue,
          tokenEstimate: estimateTokens(reply.parts),
          error: reply.error ?? null,
          aiProvider: reply.provider,
          model: reply.model,
          inputTokens: reply.usage?.inputTokens,
          outputTokens: reply.usage?.outputTokens,
          cachedInputTokens: reply.usage?.cachedInputTokens,
          finishReason: reply.finishReason,
        },
      }),
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date(), answeringUntil: null },
      }),
    ]);
    return toChatMessage(
      await this.prisma.message.findUniqueOrThrow({
        where: { id: messageId },
        select: MESSAGE_FIELDS,
      }),
    );
  }

  /**
   * Sets tool calls' outputs in a finished reply (an approval was decided,
   * an action done), so the chat shows the outcome. Null if the reply is
   * gone or still being written.
   */
  async setToolOutputs(
    messageId: string,
    outputs: Map<string, unknown>,
  ): Promise<ChatMessage | null> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.message.findUnique({
        where: { id: messageId },
        select: { parts: true, status: true },
      });
      if (!row || row.status === MessageStatus.STREAMING) return null;
      const parts = (row.parts as Record<string, unknown>[]).map((part) =>
        typeof part.toolCallId === 'string' && outputs.has(part.toolCallId)
          ? {
              ...part,
              state: 'output-available',
              output: outputs.get(part.toolCallId),
            }
          : part,
      );
      const updated = await tx.message.update({
        where: { id: messageId },
        data: {
          parts: parts as Prisma.InputJsonValue,
          tokenEstimate: estimateTokens(parts),
        },
        select: MESSAGE_FIELDS,
      });
      return toChatMessage(updated);
    });
  }

  /**
   * Marks a finished reply as being acted on (the user answered all it
   * asked; the run is doing it), or not any more. The saved reply, or null
   * if it's gone or still being written.
   */
  async setActing(
    messageId: string,
    acting: boolean,
  ): Promise<ChatMessage | null> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.message.findUnique({
        where: { id: messageId },
        select: { metadata: true, status: true },
      });
      if (!row || row.status === MessageStatus.STREAMING) return null;
      const { acting: _was, ...rest } = (row.metadata ?? {}) as Record<
        string,
        unknown
      >;
      const updated = await tx.message.update({
        where: { id: messageId },
        data: {
          metadata: (acting
            ? { ...rest, acting: true }
            : rest) as Prisma.InputJsonValue,
        },
        select: MESSAGE_FIELDS,
      });
      return toChatMessage(updated);
    });
  }

  /** The conversation's replies still marked as being acted on (the run ended without clearing them). */
  async actingIn(conversationId: string): Promise<string[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, metadata: { path: ['acting'], equals: true } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /** One message of a conversation, as the chat shows it; null if it's gone. */
  async message(messageId: string): Promise<ChatMessage | null> {
    const row = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: MESSAGE_FIELDS,
    });
    return row && toChatMessage(row);
  }

  /**
   * Starts the agent's follow-up to a reply whose approvals were decided: a
   * new reply at the end of the conversation, taking it like a sent message
   * does. Once per reply (a rerun step gets the same one). 409 while
   * another reply is being written: the caller tries again later.
   */
  async startFollowUp(
    conversationId: string,
    afterMessageId: string,
  ): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.message.findFirst({
        where: {
          conversationId,
          metadata: { path: ['followUpOf'], equals: afterMessageId },
        },
        select: { id: true },
      });
      if (existing) return existing.id;
      await this.claim(
        tx,
        conversationId,
        new Date(Date.now() + ANSWER_LOCK_MS),
      );
      // The agent that asked follows up (a teammate's approvals: the teammate).
      const asked = await tx.message.findUnique({
        where: { id: afterMessageId },
        select: { metadata: true },
      });
      // …and a follow-up on a handed task is still part of that task.
      const { agentId, taskId } = writerOf(asked?.metadata);
      const row = await tx.message.create({
        data: {
          conversationId,
          role: MessageRole.ASSISTANT,
          parts: [],
          status: MessageStatus.STREAMING,
          metadata: {
            followUpOf: afterMessageId,
            ...(agentId && { agentId }),
            ...(taskId && { taskId }),
          },
        },
        select: { id: true },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      return row.id;
    });
  }

  /**
   * In a team chat, after a reply to a message that @named several
   * members: the next one named who hasn't answered it yet writes the next
   * reply (null when they all have, or it isn't a team chat).
   */
  async startNextMention(
    conversationId: string,
    afterMessageId: string,
  ): Promise<string | null> {
    return this.prisma.$transaction(async (tx) => {
      const conversation = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: { agentId: true, teamChat: { select: { agentIds: true } } },
      });
      const after = await tx.message.findUnique({
        where: { id: afterMessageId },
        select: { seq: true },
      });
      if (!conversation?.teamChat || !after) return null;
      const asked = await tx.message.findFirst({
        where: {
          conversationId,
          role: MessageRole.USER,
          seq: { lt: after.seq },
        },
        orderBy: { seq: 'desc' },
        select: { seq: true, metadata: true },
      });
      if (!asked) return null;
      // The replies since (each, its follow-ups, a handoff's), and who they tag.
      const replies = await tx.message.findMany({
        where: {
          conversationId,
          role: MessageRole.ASSISTANT,
          seq: { gt: asked.seq },
        },
        orderBy: { seq: 'asc' },
        select: { metadata: true, parts: true },
      });
      const { agentIds } = conversation.teamChat;
      const members = (
        await tx.agent.findMany({
          where: { id: { in: agentIds } },
          select: { id: true, name: true },
        })
      ).sort((a, b) => agentIds.indexOf(a.id) - agentIds.indexOf(b.id));
      // A trading session's crew hands work on more (a review and its answer, a setup and its trade).
      const session = await tx.tradingSession.findFirst({
        where: { conversationId, status: 'running' },
        select: { id: true },
      });
      const next = whoAnswersNext(
        mentionsOf(asked.metadata),
        replies.map((r) => ({
          by: writerOf(r.metadata).agentId ?? conversation.agentId,
          text: textOf(r.parts),
        })),
        members,
        session ? SESSION_AGENT_TAGS : Math.max(AGENT_TAGS_MIN, members.length),
      );
      if (!next) return null;
      await this.claim(
        tx,
        conversationId,
        new Date(Date.now() + ANSWER_LOCK_MS),
      );
      const row = await tx.message.create({
        data: {
          conversationId,
          role: MessageRole.ASSISTANT,
          parts: [],
          status: MessageStatus.STREAMING,
          ...(next !== conversation.agentId && { metadata: { agentId: next } }),
        },
        select: { id: true },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      return row.id;
    });
  }

  /**
   * A teammate takes over a task in the conversation (handed over by the
   * reply `handoff.of`): its reply, started once however often it's asked.
   * Handing back to the conversation's own agent is its own reply again.
   */
  async startHandoff(
    conversationId: string,
    agentId: string,
    handoff: Handoff,
  ): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.message.findFirst({
        where: {
          conversationId,
          metadata: { path: ['handoff', 'of'], equals: handoff.of },
        },
        select: { id: true },
      });
      if (existing) return existing.id;
      const conversation = await tx.conversation.findUniqueOrThrow({
        where: { id: conversationId },
        select: { agentId: true, userId: true, organisationId: true },
      });
      await this.claim(
        tx,
        conversationId,
        new Date(Date.now() + ANSWER_LOCK_MS),
      );
      // Logged as a task both agents remember, for this user (AgentTasks).
      const taskId = randomUUID();
      const row = await tx.message.create({
        data: {
          conversationId,
          role: MessageRole.ASSISTANT,
          parts: [],
          status: MessageStatus.STREAMING,
          metadata: {
            ...(agentId !== conversation.agentId && { agentId }),
            handoff: { ...handoff },
            taskId,
          },
        },
        select: { id: true },
      });
      await tx.agentTask.create({
        data: {
          id: taskId,
          organisationId: conversation.organisationId,
          userId: conversation.userId,
          conversationId,
          fromAgentId: handoff.fromAgentId,
          toAgentId: agentId,
          handedInId: handoff.of,
          replyId: row.id,
          task: handoff.task,
          details: handoff.details,
        },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      return row.id;
    });
  }

  /** 409 while a run is going for the conversation: one at a time, start to finish. */
  private async notRunning(
    tx: Prisma.TransactionClient,
    conversationId: string,
  ) {
    const { runningSince } = await tx.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { runningSince: true },
    });
    if (isRunning(runningSince))
      throw new ConflictException(
        'Still working on your last message. Wait for it to finish, or stop it.',
      );
  }

  /**
   * 409 while the agent's last reply is waiting on the user (something it
   * asked to do, not answered yet) or doing what they approved: the run
   * carries on from their answer, so a new message would cut across it.
   * Only the last reply counts: an old request nobody answered doesn't
   * lock the chat.
   */
  private async notWaiting(
    tx: Prisma.TransactionClient,
    conversationId: string,
  ) {
    const last = await tx.message.findFirst({
      where: { conversationId, role: MessageRole.ASSISTANT },
      orderBy: { seq: 'desc' },
      select: { id: true, metadata: true },
    });
    if (!last) return;
    if (actingOf(last.metadata))
      throw new ConflictException(
        "Still doing what you approved. You can write once it's done.",
      );
    const asked = await tx.toolApproval.count({
      where: { messageId: last.id, status: ApprovalStatus.PENDING },
    });
    if (asked > 0)
      throw new ConflictException(
        'Answer the request above first, or choose Not now.',
      );
  }

  /** Takes the conversation for one reply; 409 while another is being written. */
  private async claim(
    tx: Prisma.TransactionClient,
    conversationId: string,
    until: Date,
  ) {
    const { count } = await tx.conversation.updateMany({
      where: {
        id: conversationId,
        OR: [{ answeringUntil: null }, { answeringUntil: { lt: new Date() } }],
      },
      data: { answeringUntil: until },
    });
    if (count === 0) {
      throw new ConflictException('Still answering your last message.');
    }
  }
}

function followUpOf(metadata: unknown): string | null {
  const value = (metadata as { followUpOf?: unknown } | null)?.followUpOf;
  return typeof value === 'string' ? value : null;
}

/** Marked running, and not so long ago that the run must have died. */
function isRunning(since: Date | null): boolean {
  return !!since && Date.now() - since.getTime() < RUN_STALE_MS;
}

/** The members a team chat message named with @, in order (stored on it). */
/** A saved message's words (its text parts). */
function textOf(parts: unknown): string {
  return Array.isArray(parts)
    ? (parts as { type?: string; text?: string }[])
        .flatMap((p) => (p.type === 'text' && p.text ? [p.text] : []))
        .join('\n')
    : '';
}

function mentionsOf(metadata: unknown): string[] {
  const mentions = (metadata as { mentions?: unknown } | null)?.mentions;
  return Array.isArray(mentions)
    ? mentions.filter((m): m is string => typeof m === 'string')
    : [];
}
