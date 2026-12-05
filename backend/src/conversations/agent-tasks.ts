import { Injectable } from '@nestjs/common';
import { ApprovalStatus, MessageStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { previewOf } from './agent-activity.js';
import { writerOf } from './chat-history.js';

/** Tasks an agent is told about: this recent, at most this many. */
const RECENT_DAYS = 14;
const RECENT_MAX = 10;

export type TaskStatus = 'working' | 'waiting' | 'done' | 'failed' | 'stopped';

/** Something the teammate asked the user for while on the task, and what became of it. */
export interface TaskAction {
  title: string;
  status: 'waiting' | 'done' | 'failed' | 'turned down' | 'no answer';
}

/** A task as an agent sees it in its instructions (TaskSummary lines). */
export interface RecentTask {
  id: string;
  createdAt: Date;
  /** Whose chat it happened in. */
  chatOf: string;
  from: string;
  to: string;
  /** Did this agent hand it over, or take it? */
  direction: 'gave' | 'took';
  task: string;
  status: string;
  outcome: string | null;
  actions: TaskAction[];
}

/** What became of an approval, in a word. */
export function actionStatus(row: {
  status: ApprovalStatus;
  error: string | null;
}): TaskAction['status'] {
  switch (row.status) {
    case ApprovalStatus.PENDING:
      return 'waiting';
    case ApprovalStatus.DENIED:
      return 'turned down';
    case ApprovalStatus.EXPIRED:
      return 'no answer';
    default:
      return row.error ? 'failed' : 'done';
  }
}

/** A task's status from its latest reply, and whether it's waiting on the user. */
export function taskStatus(
  latest: MessageStatus,
  waitingOnUser: boolean,
): TaskStatus {
  if (waitingOnUser) return 'waiting';
  switch (latest) {
    case MessageStatus.STREAMING:
      return 'working';
    case MessageStatus.DONE:
      return 'done';
    case MessageStatus.STOPPED:
      return 'stopped';
    default:
      return 'failed';
  }
}

/**
 * The log of tasks agents hand each other (hand_off, or the user handing
 * an access request to a teammate). Each agent only ever sees the tasks it
 * gave or took, for the user it's working for: not the other chats, and
 * nothing goes into its memory. Enough for "did you send the email Boki
 * asked you to?" to get a real answer.
 */
@Injectable()
export class AgentTasks {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Brings the task a reply works on up to date (if it works on one): its
   * status, the start of its latest reply, and what it asked the user for.
   * Called when a reply finishes and when its approvals are settled.
   */
  async refresh(messageId: string): Promise<void> {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { conversationId: true, metadata: true },
    });
    const { taskId } = writerOf(message?.metadata);
    if (!message || !taskId) return;
    const replies = await this.prisma.message.findMany({
      where: {
        conversationId: message.conversationId,
        metadata: { path: ['taskId'], equals: taskId },
      },
      orderBy: { seq: 'asc' },
      select: { id: true, status: true, parts: true },
    });
    const latest = replies.at(-1);
    if (!latest) return;
    const approvals = await this.prisma.toolApproval.findMany({
      where: { messageId: { in: replies.map((r) => r.id) } },
      orderBy: { createdAt: 'asc' },
      select: { messageId: true, title: true, status: true, error: true },
    });
    const outcome =
      [...replies]
        .reverse()
        .map((r) => previewOf(r.parts))
        .find(Boolean) ?? null;
    const actions: TaskAction[] = approvals.map((a) => ({
      title: a.title,
      status: actionStatus(a),
    }));
    await this.prisma.agentTask.updateMany({
      where: { id: taskId },
      data: {
        status: taskStatus(
          latest.status,
          approvals.some(
            (a) =>
              a.messageId === latest.id && a.status === ApprovalStatus.PENDING,
          ),
        ),
        outcome,
        actions: actions as object[],
      },
    });
  }

  /** The tasks the agent gave or took for the user lately, newest first. */
  async recent(userId: string, agentId: string): Promise<RecentTask[]> {
    const rows = await this.prisma.agentTask.findMany({
      where: {
        userId,
        OR: [{ fromAgentId: agentId }, { toAgentId: agentId }],
        createdAt: { gte: new Date(Date.now() - RECENT_DAYS * 86_400_000) },
      },
      orderBy: { createdAt: 'desc' },
      take: RECENT_MAX,
      select: {
        id: true,
        createdAt: true,
        task: true,
        status: true,
        outcome: true,
        actions: true,
        fromAgentId: true,
        fromAgent: { select: { name: true } },
        toAgent: { select: { name: true } },
        conversation: { select: { agent: { select: { name: true } } } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      chatOf: r.conversation.agent.name,
      from: r.fromAgent.name,
      to: r.toAgent.name,
      direction: r.fromAgentId === agentId ? 'gave' : 'took',
      task: r.task,
      status: r.status,
      outcome: r.outcome,
      actions: Array.isArray(r.actions)
        ? (r.actions as unknown as TaskAction[])
        : [],
    }));
  }
}
