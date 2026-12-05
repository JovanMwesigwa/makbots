import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { realtime, staticSchema } from 'inngest';
import { getSubscriptionToken } from 'inngest/realtime';
import {
  ApprovalStatus,
  MessageRole,
  MessageStatus,
} from '../generated/prisma/enums.js';
import { inngest } from '../inngest/client.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import { actingOf } from './chat-history.js';
import type { ReplySnapshot } from './chat-realtime.js';

/**
 * What an agent is up to for one user, as the sidebar shows it:
 * - `needs-you`: it asked them to approve something;
 * - `working`: it's writing a reply (`tool`: the tool it's using now);
 * - `done`: its last reply finished;
 * - `ready`: nothing yet, or the last reply was stopped or failed.
 */
export type AgentActivity = {
  /** The agent's id; for the team chat, the chat's id. */
  agentId: string;
  status: 'working' | 'needs-you' | 'done' | 'ready';
  /** In words: the approval's title, "Writing", the reply's first words… */
  detail: string | null;
  /** While working: the tool it's calling, e.g. "calendar_list_events". */
  tool: string | null;
  /** While working: when it started (ISO). */
  since: string | null;
  /** When that last happened (ISO): the time on the row. */
  at: string | null;
  /** Conversations with replies the user hasn't seen. */
  unread: number;
  /** Where it's happening, to open. */
  conversationId: string | null;
};

/** Published whenever an agent's activity changes for a user. */
export type ActivityEvent = AgentActivity & { organisationId: string };

/** One channel per user, `activity:<userId>`, topic `agent`: every agent they talk to. */
export const activityChannel = realtime.channel({
  name: ({ userId }: { userId: string }) => `activity:${userId}`,
  topics: { agent: { schema: staticSchema<ActivityEvent>() } },
});

/** Live updates at most this often per agent (each publish counts against Inngest's allowance); the last one always goes. */
const THROTTLE_MS = 1_500;
const PREVIEW_CHARS = 140;

type Part = { type?: string; text?: string; state?: string };
type Reply = {
  id: string;
  status: MessageStatus;
  parts: unknown;
  createdAt: Date;
  error: string | null;
  /** The user answered all it asked, and the run is doing it now. */
  acting?: boolean;
};

/** The reply's text, flattened to one line of plain words. */
export function previewOf(parts: unknown): string | null {
  if (!Array.isArray(parts)) return null;
  const text = (parts as Part[])
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => p.text)
    .join(' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`|~[\]]/g, '')
    .replace(/\(https?:[^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.length > PREVIEW_CHARS
    ? `${text.slice(0, PREVIEW_CHARS - 1)}…`
    : text;
}

/** What a reply being written is doing now: calling a tool, writing, or thinking. */
export function workingOn(parts: unknown): {
  tool: string | null;
  detail: string;
} {
  const list = Array.isArray(parts) ? (parts as Part[]) : [];
  const last = list.at(-1);
  if (
    last?.type?.startsWith('tool-') &&
    (last.state === 'input-streaming' || last.state === 'input-available')
  )
    return { tool: last.type.slice('tool-'.length), detail: 'Using a tool' };
  if (list.some((p) => p.type === 'text' && p.text))
    return { tool: null, detail: 'Writing' };
  return { tool: null, detail: 'Thinking' };
}

/**
 * The status rules, in order: something waiting for the user, a reply being
 * written, then how the last reply ended.
 */
export function activityOf(
  agentId: string,
  latest: { conversationId: string; reply: Reply | null } | null,
  pending: { title: string; conversationId: string; createdAt: Date } | null,
  writing: { conversationId: string; reply: Reply } | null,
  unread: number,
): AgentActivity {
  const base = { agentId, tool: null, since: null, unread };
  if (pending)
    return {
      ...base,
      status: 'needs-you',
      detail: pending.title,
      at: pending.createdAt.toISOString(),
      conversationId: pending.conversationId,
    };
  if (writing) {
    const now = workingOn(writing.reply.parts);
    return {
      ...base,
      status: 'working',
      ...now,
      since: writing.reply.createdAt.toISOString(),
      at: writing.reply.createdAt.toISOString(),
      conversationId: writing.conversationId,
    };
  }
  // Doing what the user approved (a payment going through): still at work.
  if (latest?.reply?.acting)
    return {
      ...base,
      status: 'working',
      detail: 'Working on what you approved',
      since: latest.reply.createdAt.toISOString(),
      at: latest.reply.createdAt.toISOString(),
      conversationId: latest.conversationId,
    };
  const reply = latest?.reply;
  if (!latest || !reply)
    return {
      ...base,
      status: 'ready',
      detail: null,
      at: null,
      conversationId: latest?.conversationId ?? null,
    };
  const at = reply.createdAt.toISOString();
  const where = { at, conversationId: latest.conversationId };
  switch (reply.status) {
    // A failed reply (the model timing out, a tool's error) has ended: as
    // a stopped one, nothing waits for the user.
    case MessageStatus.FAILED:
      return {
        ...base,
        ...where,
        status: 'ready',
        detail: "Couldn't finish a reply",
      };
    case MessageStatus.STOPPED:
      return { ...base, ...where, status: 'ready', detail: 'Stopped' };
    default:
      return {
        ...base,
        ...where,
        status: 'done',
        detail: previewOf(reply.parts),
      };
  }
}

const REPLY_FIELDS = {
  id: true,
  status: true,
  parts: true,
  createdAt: true,
  error: true,
  metadata: true,
} as const;

/**
 * Each agent's activity for the user it's working for (AgentActivity),
 * read from the conversations and approvals, and sent live over Inngest
 * Realtime as it changes: every reply snapshot, decision and read passes
 * through `changed`.
 */
@Injectable()
export class AgentActivityService implements OnModuleDestroy {
  private readonly logger = new Logger(AgentActivityService.name);
  /** Per user and agent: the throttle window, and whether something changed during it. */
  private readonly windows = new Map<
    string,
    {
      timer: ReturnType<typeof setTimeout>;
      dirty: boolean;
      snapshot?: ReplySnapshot;
    }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  onModuleDestroy() {
    for (const { timer } of this.windows.values()) clearTimeout(timer);
    this.windows.clear();
  }

  /** Every agent of the organisation, for the user (a member). */
  async list(
    user: PublicUser,
    organisationId: string,
  ): Promise<AgentActivity[]> {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const agents = await this.prisma.agent.findMany({
      where: { organisationId },
      select: { id: true },
    });
    const team = await this.prisma.teamChat.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId } },
      select: { id: true, conversationId: true },
    });
    return Promise.all([
      ...agents.map((a) => this.forAgent(user.id, organisationId, a.id)),
      ...(team ? [this.forTeam(user.id, organisationId, team)] : []),
    ]);
  }

  /** One agent's activity for one user, in its own chats. A live snapshot, newer than what's saved, wins for its reply. */
  async forAgent(
    userId: string,
    organisationId: string,
    agentId: string,
    snapshot?: ReplySnapshot,
  ): Promise<AgentActivity> {
    // Its own chats: what it does in the team chat is the team chat's row.
    const { activity } = await this.read(
      agentId,
      { userId, organisationId, agentId, teamChat: null },
      { agentId, conversation: { teamChat: null } },
      userId,
      organisationId,
      snapshot,
    );
    return activity;
  }

  /**
   * The team chat's activity for its user, keyed by the chat's id: as an
   * agent's, with who it's about in front ("Koko: Writing").
   */
  async forTeam(
    userId: string,
    organisationId: string,
    chat: { id: string; conversationId: string },
    snapshot?: ReplySnapshot,
  ): Promise<AgentActivity> {
    const [{ activity, by }, conversation] = await Promise.all([
      this.read(
        chat.id,
        { id: chat.conversationId },
        { conversationId: chat.conversationId },
        userId,
        organisationId,
        snapshot,
      ),
      this.prisma.conversation.findUnique({
        where: { id: chat.conversationId },
        select: { agentId: true },
      }),
    ]);
    const who = by ?? conversation?.agentId;
    if (!who || !activity.detail || activity.status === 'ready')
      return activity;
    const agent = await this.prisma.agent.findUnique({
      where: { id: who },
      select: { name: true },
    });
    return agent
      ? {
          ...activity,
          detail: `${displayName(agent.name)}: ${activity.detail}`,
        }
      : activity;
  }

  /**
   * The activity in some conversations (`where`), with the approvals
   * waiting in them (`approvals`), and the agent it's about when a reply
   * names one (a team chat's member's; null: the conversation's own).
   */
  private async read(
    key: string,
    where: Prisma.ConversationWhereInput,
    approvals: Prisma.ToolApprovalWhereInput,
    userId: string,
    organisationId: string,
    snapshot?: ReplySnapshot,
  ): Promise<{ activity: AgentActivity; by: string | null }> {
    const mine = { ...where, userId, organisationId };
    const [pending, latest, streaming, unread] = await Promise.all([
      this.prisma.toolApproval.findFirst({
        where: {
          ...approvals,
          requestedForId: userId,
          organisationId,
          status: ApprovalStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
        select: {
          title: true,
          conversationId: true,
          createdAt: true,
          agentId: true,
        },
      }),
      this.prisma.conversation.findFirst({
        where: mine,
        orderBy: { lastMessageAt: 'desc' },
        select: {
          id: true,
          messages: {
            where: { role: MessageRole.ASSISTANT },
            orderBy: { seq: 'desc' },
            take: 1,
            select: REPLY_FIELDS,
          },
        },
      }),
      this.prisma.message.findFirst({
        where: {
          role: MessageRole.ASSISTANT,
          status: MessageStatus.STREAMING,
          conversation: mine,
        },
        orderBy: { createdAt: 'desc' },
        select: { ...REPLY_FIELDS, conversationId: true },
      }),
      this.prisma.conversation.count({
        where: {
          ...mine,
          lastMessageAt: { gt: this.prisma.conversation.fields.lastReadAt },
          answeringUntil: null,
        },
      }),
    ]);
    const live = (
      row: (Reply & { metadata: unknown }) | undefined | null,
    ): Reply | null => {
      if (!row) return null;
      const { metadata, ...reply } = row;
      if (snapshot?.messageId !== reply.id)
        return { ...reply, acting: actingOf(metadata) };
      return {
        ...reply,
        parts: snapshot.parts,
        status: snapshot.status.toUpperCase() as MessageStatus,
        acting: snapshot.acting === true,
      };
    };
    const writingReply = live(streaming);
    const writing =
      streaming && writingReply?.status === MessageStatus.STREAMING
        ? { conversationId: streaming.conversationId, reply: writingReply }
        : null;
    const activity = activityOf(
      key,
      latest && { conversationId: latest.id, reply: live(latest.messages[0]) },
      pending,
      writing,
      unread,
    );
    const by =
      activity.status === 'needs-you'
        ? (pending?.agentId ?? null)
        : writerOf(
            (writing ? streaming : latest?.messages[0])?.metadata ?? null,
          );
    return { activity, by };
  }

  /**
   * Something happened in a conversation (a reply grew or ended, a
   * decision, a read): its agent's activity is sent again, at most every
   * THROTTLE_MS, always ending on the latest.
   */
  changed(conversationId: string, snapshot?: ReplySnapshot): void {
    void this.prisma.conversation
      .findUnique({
        where: { id: conversationId },
        select: {
          userId: true,
          organisationId: true,
          agentId: true,
          teamChat: { select: { id: true } },
        },
      })
      .then((c) => {
        if (!c) return;
        const team = c.teamChat && {
          id: c.teamChat.id,
          conversationId,
        };
        const key = `${c.userId}:${team ? team.id : c.agentId}`;
        const open = this.windows.get(key);
        if (open) {
          open.dirty = true;
          if (snapshot) open.snapshot = snapshot;
          return;
        }
        const run = (s?: ReplySnapshot) =>
          this.publish(c.userId, c.organisationId, () =>
            team
              ? this.forTeam(c.userId, c.organisationId, team, s)
              : this.forAgent(c.userId, c.organisationId, c.agentId, s),
          );
        const window = {
          dirty: false,
          snapshot: undefined as ReplySnapshot | undefined,
          timer: setTimeout(() => {
            const w = this.windows.get(key);
            this.windows.delete(key);
            if (w?.dirty) this.changed(conversationId, w.snapshot);
          }, THROTTLE_MS),
        };
        this.windows.set(key, window);
        void run(snapshot);
      })
      .catch((error: unknown) =>
        this.logger.warn(
          `Couldn't update an agent's activity: ${String(error)}`,
        ),
      );
  }

  private async publish(
    userId: string,
    organisationId: string,
    read: () => Promise<AgentActivity>,
  ) {
    try {
      const activity = await read();
      await inngest.realtime.publish(activityChannel({ userId }).agent, {
        ...activity,
        organisationId,
      });
    } catch (error) {
      this.logger.warn(
        `Couldn't publish an agent's activity: ${String(error)}`,
      );
    }
  }

  /** The browser's access to the user's own activity channel. */
  async token(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const token = await getSubscriptionToken(inngest, {
      channel: activityChannel({ userId: user.id }),
      topics: ['agent'],
    });
    if (!token.key) throw new Error('Inngest returned no subscription token');
    return {
      key: token.key,
      apiBaseUrl: token.apiBaseUrl,
      channel: `activity:${user.id}`,
      topic: 'agent' as const,
    };
  }
}

/** The member a team chat's reply names as its writer (none: the lead). */
function writerOf(metadata: unknown): string | null {
  const id = (metadata as { agentId?: unknown } | null)?.agentId;
  return typeof id === 'string' ? id : null;
}

/** As the app shows names: "koko" → "Koko". */
const displayName = (name: string) =>
  name.charAt(0).toUpperCase() + name.slice(1);
