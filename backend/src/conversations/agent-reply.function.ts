import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';
import { AgentReplyService } from './agent-reply.service.js';
import {
  APPROVAL_EVENT,
  REPLY_EVENT,
  type ReplyRequest,
} from './chat-queue.js';
import { ReplyRunner, type ReplySteps } from './reply-runner.js';

/** How long one wait lasts before the run checks the approvals again. */
const WAIT = '1h';
/** Approvals nobody answers expire after this many waits (3 days). */
const MAX_WAITS = 72;

/**
 * The Inngest function that writes agents' replies in the background
 * (served at /api/inngest, see main.ts), one run at a time per
 * conversation. Each piece is a step (ReplyRunner): a crash reruns only the
 * piece it was in, and waiting for an approval costs nothing while it waits.
 */
@Injectable()
export class AgentReplyFunction {
  readonly fn;

  constructor(replies: AgentReplyService, runner: ReplyRunner) {
    this.fn = inngest.createFunction(
      {
        id: 'agent-reply',
        name: 'Agent reply',
        triggers: [{ event: REPLY_EVENT }],
        concurrency: { limit: 1, key: 'event.data.conversationId' },
        retries: 4,
        onFailure: async ({ event }) => {
          await replies.giveUp(event.data.event.data as ReplyRequest);
        },
      },
      async ({ event, step }) => {
        const steps: ReplySteps = {
          run: (id, fn) => step.run(id, fn) as never,
          waitForDecision: async (id, messageId) => {
            await step.waitForEvent(id, {
              event: APPROVAL_EVENT,
              timeout: WAIT,
              if: `async.data.messageId == ${JSON.stringify(messageId)}`,
            });
          },
          maxWaits: MAX_WAITS,
        };
        return runner.run(event.data as ReplyRequest, steps);
      },
    );
  }
}
