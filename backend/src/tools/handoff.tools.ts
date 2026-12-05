import { Injectable } from '@nestjs/common';
import { AgentFunction } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { PrismaService } from '../prisma/prisma.service.js';
import { currentReply, handedOver, type HandedOver } from './reply-context.js';
import { handedByOf } from './task.tools.js';
import { objectSchema } from './tool-schema.js';

const MAX_DETAILS = 6;

/** What hand_off answers: the teammate who takes the task over (the run then starts their reply). */
export interface HandoffOutput {
  handoff: {
    agentId: string;
    name: string;
    role: string;
    task: string;
    details: string[];
  };
}

/**
 * Lets an agent tag a teammate (another agent of the organisation) to take
 * a task over in the same conversation: one that can do what it can't (an
 * app it hasn't access to), or that it's better at. Nothing is done here:
 * once the reply ends, the teammate writes the next one, told the task and
 * the details, with its own access (its own approvals). The conversation
 * stays with its agent afterwards.
 */
@Injectable()
@Can.Anyone()
export class HandoffTools {
  constructor(private readonly prisma: PrismaService) {}

  @AgentFunction({
    name: 'hand_off',
    description:
      "Hands a task over to a teammate (another agent, by name, from your instructions) in this chat: they reply next, with their own access, and do it. Use it when a teammate can do what was asked and you can't (e.g. they have access to an app you don't), or they're clearly better placed. Give them the task and the details they need, so the user needn't repeat anything. Then end your reply with one short sentence saying who is taking over.",
    inputSchema: objectSchema<{ to: string; task: string; details?: string[] }>(
      {
        to: {
          type: 'string',
          description: 'The teammate\'s name, e.g. "Tuki"',
          maxLength: 100,
        },
        task: {
          type: 'string',
          description:
            'What they should do, in a sentence, e.g. "Add the call with Ana on Friday at 15:00 to the calendar"',
          maxLength: 500,
        },
        details: {
          type: 'array',
          description: `What they need to know, a short line each (at most ${MAX_DETAILS}), e.g. "Ana: ana@example.com"`,
          items: { type: 'string', maxLength: 200 },
          maxItems: MAX_DETAILS,
        },
      },
      ['to', 'task'],
    ),
  })
  async handOff(input: {
    to: string;
    task: string;
    details?: string[];
  }): Promise<HandoffOutput | HandedOver | { error: string }> {
    const reply = currentReply();
    // Handed over already in this reply: once is enough.
    const done = handedOver();
    if (done) return done;
    const teammates = await this.prisma.agent.findMany({
      where: {
        organisationId: reply.organisationId,
        id: { not: reply.agentId },
      },
      select: { id: true, name: true, role: true },
    });
    const wanted = input.to.trim().replace(/^@/, '').toLowerCase();
    const found = teammates.filter(
      (t) => t.name.toLowerCase() === wanted || t.id === input.to.trim(),
    );
    if (found.length !== 1)
      return {
        error: teammates.length
          ? `There's no teammate called "${input.to}". Your teammates: ${teammates.map((t) => t.name).join(', ')}.`
          : 'You have no teammates to hand this to.',
      };
    const task = input.task.trim();
    if (!task) return { error: 'Say what they should do.' };
    const [teammate] = found;
    // No ping-pong: the teammate who just handed it over doesn't get it back.
    if (teammate.id === (await handedByOf(this.prisma, reply.messageId)))
      return {
        error: `${teammate.name} just handed you this task, so don't hand it back. Do it yourself, or tell the user plainly what's stopping you.`,
      };
    reply.handedTo = teammate.name;
    return {
      handoff: {
        agentId: teammate.id,
        name: teammate.name,
        role: teammate.role,
        task,
        details: (input.details ?? [])
          .map((d) => d.trim())
          .filter(Boolean)
          .slice(0, MAX_DETAILS),
      },
    };
  }
}

/** The handoff a reply's parts end with, if it handed a task over. */
export function handoffIn(parts: unknown[]): HandoffOutput['handoff'] | null {
  for (const part of [...parts].reverse()) {
    const p = part as { type?: string; state?: string; output?: unknown };
    if (p.type !== 'tool-hand_off' || p.state !== 'output-available') continue;
    const handoff = (p.output as Partial<HandoffOutput> | null)?.handoff;
    if (handoff?.agentId) return handoff;
  }
  return null;
}
