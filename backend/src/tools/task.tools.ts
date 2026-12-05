import { Injectable } from '@nestjs/common';
import { AgentFunction } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { PrismaService } from '../prisma/prisma.service.js';
import { currentReply } from './reply-context.js';
import { objectSchema } from './tool-schema.js';

/** Tasks task_details looks through for an id (the instructions list at most 10). */
const LOOKUP = 50;
/** Each reply's text, at most. */
const REPLY_CHARS = 4_000;

type Part = { type?: string; text?: string };

/**
 * Lets an agent read up on a task it handed a teammate, or was handed (its
 * instructions list the recent ones): what the teammate said and what came
 * of it. Only its own tasks, for the user it's working for.
 */
@Injectable()
@Can.Anyone()
export class TaskTools {
  constructor(private readonly prisma: PrismaService) {}

  @AgentFunction({
    name: 'task_details',
    description:
      'Reads a task you handed a teammate or a teammate handed you (from the list in your instructions, by its id): what was asked, what the agent doing it said, and what was asked of the user and what came of it.',
    inputSchema: objectSchema<{ id: string }>(
      {
        id: {
          type: 'string',
          description: 'The task\'s id, e.g. "3f2a9c1e"',
          maxLength: 64,
        },
      },
      ['id'],
    ),
  })
  async taskDetails(input: { id: string }) {
    const reply = currentReply();
    const wanted = input.id
      .trim()
      .replace(/^\[|\]$/g, '')
      .toLowerCase();
    const tasks = await this.prisma.agentTask.findMany({
      where: {
        userId: reply.userId,
        organisationId: reply.organisationId,
        OR: [{ fromAgentId: reply.agentId }, { toAgentId: reply.agentId }],
      },
      orderBy: { createdAt: 'desc' },
      take: LOOKUP,
      select: { id: true },
    });
    const found =
      wanted.length >= 4 && tasks.find((t) => t.id.startsWith(wanted));
    if (!found) return { error: `You have no task with the id "${input.id}".` };
    const task = await this.prisma.agentTask.findUniqueOrThrow({
      where: { id: found.id },
      select: {
        conversationId: true,
        task: true,
        details: true,
        status: true,
        actions: true,
        createdAt: true,
        fromAgent: { select: { name: true } },
        toAgent: { select: { name: true } },
        conversation: { select: { agent: { select: { name: true } } } },
      },
    });
    const replies = await this.prisma.message.findMany({
      where: {
        conversationId: task.conversationId,
        metadata: { path: ['taskId'], equals: found.id },
      },
      orderBy: { seq: 'asc' },
      select: { parts: true, createdAt: true },
    });
    return {
      task: task.task,
      details: task.details,
      handedBy: task.fromAgent.name,
      handedTo: task.toAgent.name,
      inChatOf: task.conversation.agent.name,
      handedAt: task.createdAt.toISOString(),
      status: task.status,
      askedTheUser: task.actions,
      replies: replies
        .map((r) => ({ at: r.createdAt.toISOString(), text: textOf(r.parts) }))
        .filter((r) => r.text),
    };
  }
}

/** A reply's text, as written. */
function textOf(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  const text = (parts as Part[])
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => p.text)
    .join('\n')
    .trim();
  return text.length > REPLY_CHARS
    ? `${text.slice(0, REPLY_CHARS - 1)}…`
    : text;
}

/**
 * Who handed the reply being written its task (it, or the reply it follows
 * up), so it isn't handed straight back to them.
 */
export async function handedByOf(
  prisma: PrismaService,
  messageId: string,
): Promise<string | null> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { metadata: true },
  });
  const taskId = (message?.metadata as { taskId?: unknown } | null)?.taskId;
  if (typeof taskId !== 'string') return null;
  const task = await prisma.agentTask.findUnique({
    where: { id: taskId },
    select: { fromAgentId: true },
  });
  return task?.fromAgentId ?? null;
}
