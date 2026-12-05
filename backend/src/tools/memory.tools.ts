import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from './approvals.service.js';
import { currentReply } from './reply-context.js';
import { objectSchema } from './tool-schema.js';

/**
 * The agent's long-lived memory (Agent.memory, part of its instructions).
 * Writing to it changes how the agent behaves for everyone, so it waits for
 * the user's approval: the tool only asks.
 */
@Injectable()
@Can.Anyone()
export class MemoryTools {
  constructor(private readonly approvals: ApprovalsService) {}

  @AgentFunction({
    name: 'remember',
    description:
      'Asks the user to approve saving a note to your long-term memory (kept between conversations, for everyone you work with). Use it for durable facts, preferences or decisions worth keeping, not for passing details. It answers "pending": the note is saved only once the user approves, and you will be told the outcome.',
    inputSchema: objectSchema<{ note: string }>(
      {
        note: {
          type: 'string',
          description:
            'The note, one or two sentences, written to stand on its own',
          maxLength: 500,
        },
      },
      ['note'],
    ),
  })
  async remember({ note }: { note: string }, ctx: AgentFunctionContext) {
    return this.approvals.request(currentReply(), {
      toolCallId: ctx.toolCallId,
      toolName: 'remember',
      input: { note },
      title: 'Save to memory',
      detail: note.trim(),
    });
  }
}
