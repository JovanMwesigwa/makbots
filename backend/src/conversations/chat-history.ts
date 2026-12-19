import type { UIMessage } from 'ai';
import { MessageRole, MessageStatus } from '../generated/prisma/enums.js';

/** A stored message, as read for the history or the thread. */
export interface StoredMessage {
  id: string;
  role: MessageRole;
  parts: unknown;
  metadata: unknown;
  tokenEstimate: number;
  status: MessageStatus;
  error: string | null;
  createdAt: Date;
}

export type ChatMessageStatus = 'streaming' | 'done' | 'stopped' | 'failed';

/**
 * Where a user's message was sent from, when not the app (stored in the
 * message's metadata): the agent's reply goes back there too.
 */
export type MessageSource = 'telegram' | 'slack' | 'session';

/** Where a stored user message was sent from (none: the app). */
export function sourceOf(metadata: unknown): MessageSource | undefined {
  const via = (metadata as { via?: unknown } | null)?.via;
  return via === 'telegram' || via === 'slack' || via === 'session'
    ? via
    : undefined;
}

/** What the browser gets on each message besides its parts. */
export interface ChatMessageMetadata {
  createdAt: string;
  /** Agent replies are written in the background: where this one is. */
  status: ChatMessageStatus;
  /** Why a failed reply failed. */
  error?: string;
  /** A teammate's reply in this conversation: the agent who wrote it (none: the conversation's agent). */
  agentId?: string;
  /** A reply a teammate was handed: who handed it over, from which reply, and the task. */
  handoff?: Handoff;
  /** Replies working on a handed task (the handed reply and its follow-ups): the task's log entry. */
  taskId?: string;
  /**
   * The user has answered all it asked, and the run is doing it now (a
   * payment going through, an event being added): set from the answer until
   * the follow-up has started, or the run has ended. The chat is busy.
   */
  acting?: true;
}

/** A task one agent passed to another in a conversation. */
export interface Handoff {
  /** The reply that handed it over. */
  of: string;
  fromAgentId: string;
  task: string;
  /** What the teammate was told, so the user needn't repeat it. */
  details: string[];
}

/** Who wrote a stored reply, and the handoff it answers, from its metadata. */
export function writerOf(metadata: unknown): {
  agentId?: string;
  handoff?: Handoff;
  taskId?: string;
} {
  const m = (metadata ?? {}) as {
    agentId?: unknown;
    handoff?: unknown;
    taskId?: unknown;
  };
  const h = m.handoff as Partial<Handoff> | undefined;
  return {
    ...(typeof m.agentId === 'string' && { agentId: m.agentId }),
    ...(typeof m.taskId === 'string' && { taskId: m.taskId }),
    ...(h &&
      typeof h.of === 'string' &&
      typeof h.fromAgentId === 'string' &&
      typeof h.task === 'string' && {
        handoff: {
          of: h.of,
          fromAgentId: h.fromAgentId,
          task: h.task,
          details: Array.isArray(h.details)
            ? h.details.filter((d): d is string => typeof d === 'string')
            : [],
        },
      }),
  };
}

export const STATUS_OF: Record<MessageStatus, ChatMessageStatus> = {
  STREAMING: 'streaming',
  DONE: 'done',
  STOPPED: 'stopped',
  FAILED: 'failed',
};

export type ChatMessage = UIMessage<ChatMessageMetadata>;

const ROLES: Record<MessageRole, ChatMessage['role']> = {
  USER: 'user',
  ASSISTANT: 'assistant',
  SYSTEM: 'system',
};

export const ROLE_OF: Record<ChatMessage['role'], MessageRole> = {
  user: MessageRole.USER,
  assistant: MessageRole.ASSISTANT,
  system: MessageRole.SYSTEM,
};

/**
 * Marks of teammates' replies (teammateNote's, and an older one) that a
 * model copied into its own words.
 */
const TEAMMATE_MARKS =
  /\[(?:Written by your teammate [^\]\n]{1,60}|[^\]\n]{1,60}, your teammate, replied in this chat \(not you\)):\]\s*/g;

export function withoutTeammateMarks(text: string): string {
  const clean = text.replace(TEAMMATE_MARKS, '');
  return clean === text ? text : clean.trim();
}

/** An agent reply's text parts without teammate marks (see withoutTeammateMarks). */
export function withoutMarksIn<T>(parts: T[]): T[] {
  return parts.map((part) => {
    const p = part as { type?: string; text?: string };
    return p.type === 'text' && typeof p.text === 'string'
      ? ({ ...p, text: withoutTeammateMarks(p.text) } as T)
      : part;
  });
}

/**
 * A reply's parts without the text the agent wrote after a call that's
 * waiting for the user's approval: its card is what they act on, and a
 * sentence under it ("Once you approve, I'll…") reads as if it were done.
 * Later calls (another card) stay.
 */
export function withoutTextAfterAsking<T>(parts: T[]): T[] {
  const asked = parts.findIndex((part) => {
    const p = part as { type?: string; output?: unknown };
    const output = p.output as { approvalId?: unknown; status?: unknown };
    return (
      (p.type?.startsWith('tool-') || p.type === 'dynamic-tool') &&
      !!output &&
      typeof output === 'object' &&
      typeof output.approvalId === 'string' &&
      output.status === 'pending'
    );
  });
  if (asked < 0) return parts;
  return parts.filter(
    (part, i) => i <= asked || (part as { type?: string }).type !== 'text',
  );
}

/** A row → the UIMessage useChat shows and convertToModelMessages() reads. */
export function toChatMessage(row: StoredMessage): ChatMessage {
  const parts = row.parts as ChatMessage['parts'];
  return {
    id: row.id,
    role: ROLES[row.role],
    parts:
      row.role === MessageRole.ASSISTANT && Array.isArray(parts)
        ? withoutMarksIn(parts)
        : parts,
    metadata: {
      createdAt: row.createdAt.toISOString(),
      status: STATUS_OF[row.status],
      ...(row.error && { error: row.error }),
      ...writerOf(row.metadata),
      ...(actingOf(row.metadata) && { acting: true as const }),
    },
  };
}

/** Is the run doing what the user just approved in this reply (ChatMessageMetadata.acting)? */
export function actingOf(metadata: unknown): boolean {
  return (metadata as { acting?: unknown } | null)?.acting === true;
}

/** Rough token count (about 4 characters a token): to fit history into the context, not to bill. */
export function estimateTokens(parts: unknown): number {
  return Math.ceil(JSON.stringify(parts ?? '').length / 4);
}

/**
 * What the model reads: the user's messages and the replies that were
 * written (finished, or stopped part way). Failed and unfinished replies
 * are left out.
 */
export function readable(message: StoredMessage): boolean {
  if (message.role !== MessageRole.ASSISTANT) return true;
  const written =
    message.status === MessageStatus.DONE ||
    message.status === MessageStatus.STOPPED;
  return written && Array.isArray(message.parts) && message.parts.length > 0;
}

/**
 * The newest messages that fit in `budget` estimated tokens (newest first in,
 * oldest first out), starting at a user message: providers refuse a history
 * that opens with an answer, or with a tool result whose call was cut off.
 */
export function fitHistory<T extends StoredMessage>(
  newestFirst: T[],
  budget: number,
): T[] {
  const kept: T[] = [];
  let used = 0;
  for (const message of newestFirst) {
    if (used + message.tokenEstimate > budget) break;
    used += message.tokenEstimate;
    kept.push(message);
  }
  kept.reverse();
  const firstUser = kept.findIndex((m) => m.role === MessageRole.USER);
  return firstUser === -1 ? [] : kept.slice(firstUser);
}

/** A conversation's title from its first message: the first line, cut at a word near 80 characters. */
export function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0].replace(/\s+/g, ' ');
  if (line.length <= 80) return line;
  const cut = line.slice(0, 80);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
