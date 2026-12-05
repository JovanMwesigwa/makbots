import { Injectable } from '@nestjs/common';
import type { HandedOff } from '../integrations/grants/access.tools.js';
import { ApprovalsService } from '../tools/approvals.service.js';
import { AgentReplyService, type WrittenReply } from './agent-reply.service.js';
import { AgentTasks } from './agent-tasks.js';
import type { ReplyRequest } from './chat-queue.js';
import type { ChatMessage } from './chat-history.js';
import { ChatRealtime, snapshotOf } from './chat-realtime.js';
import { ConversationsService } from './conversations.service.js';
import { ReplyOutlets } from './reply-outlets.js';

/** Follow-ups after approvals, at most, per message the user sent. */
const MAX_FOLLOW_UPS = 3;
/** Tasks handed between agents, at most, per message the user sent. */
const MAX_HANDOFFS = 2;

/**
 * The durable steps a run is made of: Inngest's (`step.run`,
 * `step.waitForEvent`) in production, plain calls in tests. A step that
 * finished isn't run again when the run resumes.
 */
export interface ReplySteps {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /**
   * Waits for a decision on one of the reply's approvals, or until a while
   * has passed (the caller checks again either way).
   */
  waitForDecision(id: string, messageId: string): Promise<void>;
  /** Waits this many times before giving up on approvals nobody answered. */
  readonly maxWaits: number;
}

/**
 * One background run for a message: the agent writes its reply (tools run
 * as it goes). If it asked the user to approve something, the run waits,
 * for days if need be, with nothing running, then does what was approved
 * and the agent follows up with a new reply. Closing the laptop doesn't
 * stop any of it.
 */
@Injectable()
export class ReplyRunner {
  constructor(
    private readonly replies: AgentReplyService,
    private readonly conversations: ConversationsService,
    private readonly approvals: ApprovalsService,
    private readonly realtime: ChatRealtime,
    private readonly tasks: AgentTasks,
    private readonly outlets: ReplyOutlets,
  ) {}

  /**
   * The whole run, start to finish: the conversation is running until its
   * last step says it's over (or the run gives up, AgentReplyService.giveUp).
   */
  async run(first: ReplyRequest, steps: ReplySteps): Promise<WrittenReply> {
    const written = await this.rounds(first, steps);
    await steps.run('end-run', () => this.endRun(first.conversationId));
    return written;
  }

  /** Over: the chat isn't running any more, and is told so. */
  async endRun(conversationId: string): Promise<void> {
    await this.conversations.endRun(conversationId);
    await this.realtime
      .publishRun(conversationId, false)
      .catch(() => undefined); // the saved conversation is the truth
  }

  private async rounds(
    first: ReplyRequest,
    steps: ReplySteps,
  ): Promise<WrittenReply> {
    let request = first;
    let handoffs = 0;
    for (let round = 0; ; round++) {
      const at = round === 0 ? '' : `-${round}`;
      const written = await steps.run(`write-reply${at}`, () =>
        this.replies.write(request),
      );
      // Sent on where the user talks to the agent from (Telegram), once.
      await steps.run(`send-on${at}`, () =>
        this.outlets.written({
          conversationId: request.conversationId,
          messageId: request.messageId,
        }),
      );
      if (written.approvals.length === 0) {
        // It handed a task to a teammate: they write the next reply.
        if (!written.handoff || !written.agentId || handoffs >= MAX_HANDOFFS) {
          // A team chat message that named several members: the next answers.
          const next =
            written.status === 'DONE'
              ? await steps.run(`next-mention${at}`, () =>
                  this.conversations.startNextMention(
                    request.conversationId,
                    request.messageId,
                  ),
                )
              : null;
          if (!next) return written;
          request = { ...request, messageId: next };
          continue;
        }
        handoffs++;
        const { agentId, task, details } = written.handoff;
        const from = written.agentId;
        const of = request.messageId;
        const messageId = await steps.run(`hand-off${at}`, () =>
          this.conversations.startHandoff(request.conversationId, agentId, {
            of,
            fromAgentId: from,
            task,
            details,
          }),
        );
        request = { ...request, messageId };
        continue;
      }

      // Wait for the user, re-checking now and then: a decision made just
      // before the wait began isn't missed for long.
      for (let i = 0; i < steps.maxWaits; i++) {
        const open = await steps.run(`check-approvals${at}-${i}`, () =>
          this.approvals.pending(request.messageId),
        );
        if (!open) break;
        await steps.waitForDecision(`approval${at}-${i}`, request.messageId);
      }

      // A handoff in the same reply waits on the answers: it goes ahead only
      // if all was approved, and is dropped if anything was turned down.
      const handoff =
        written.handoff && written.agentId && handoffs < MAX_HANDOFFS
          ? { ...written.handoff, fromAgentId: written.agentId }
          : undefined;
      const next = await steps.run(`settle-approvals${at}`, async () => {
        // Busy from here until the next reply exists (or there's none).
        await this.acting(request, true);
        try {
          const started = await this.settle(
            request,
            round < MAX_FOLLOW_UPS,
            handoff,
          );
          if (started) await this.publishStarted(request, started.messageId);
          return started;
        } finally {
          await this.acting(request, false);
        }
      });
      if (next && handoff) handoffs++;
      if (!next) return written;
      request = next;
    }
  }

  /**
   * Does what was approved (once each), gives up on what wasn't answered,
   * shows the outcomes in the reply, and starts the agent's follow-up
   * (unless nothing was decided, or `followUp` is false).
   */
  private async settle(
    request: ReplyRequest,
    followUp: boolean,
    handoff?: {
      agentId: string;
      fromAgentId: string;
      task: string;
      details: string[];
    },
  ): Promise<ReplyRequest | null> {
    const settled = await this.approvals.settle(request.messageId, {
      expire: true,
    });
    const message = await this.conversations.setToolOutputs(
      request.messageId,
      new Map(settled.map((a) => [a.toolCallId, a.output])),
    );
    if (message) await this.publish(request.conversationId, message);
    // What the user decided shows on the task it was asked for.
    await this.tasks.refresh(request.messageId);
    const decided = settled.some((a) => a.output.status !== 'expired');
    // The reply's own handoff, only if the user approved everything it asked.
    const allApproved = settled.every(
      (a) => a.output.status === 'approved' && !a.output.error,
    );
    if (handoff && allApproved)
      return this.handOver(request, handoff.agentId, {
        of: request.messageId,
        fromAgentId: handoff.fromAgentId,
        task: handoff.task,
        details: handoff.details,
      });
    if (!followUp || !decided) return null;
    // Handed to a teammate instead of giving access: they reply, not the agent.
    const handed = settled
      .map(
        (a) =>
          (a.output.result as { handedOff?: HandedOff } | undefined)?.handedOff,
      )
      .find((h) => h?.agentId);
    if (handed)
      return this.handOver(request, handed.agentId, {
        of: request.messageId,
        fromAgentId: handed.fromAgentId,
        task: handed.task,
        details: handed.details,
      });
    const messageId = await this.conversations.startFollowUp(
      request.conversationId,
      request.messageId,
    );
    return { ...request, messageId };
  }

  /**
   * Marks the reply as being acted on, or not any more, and tells the chat:
   * it shows the run at work between the user's answer and what follows.
   */
  private async acting(request: ReplyRequest, on: boolean): Promise<void> {
    const message = await this.conversations.setActing(request.messageId, on);
    if (message) await this.publish(request.conversationId, message);
  }

  /** The next reply, empty and being written, shown before the mark above goes: the chat is never idle in between. */
  private async publishStarted(request: ReplyRequest, messageId: string) {
    const message = await this.conversations.message(messageId);
    if (message) await this.publish(request.conversationId, message);
  }

  private async publish(conversationId: string, message: ChatMessage) {
    await this.realtime
      .publish(conversationId, snapshotOf(message))
      .catch(() => undefined); // the saved reply is the truth
  }

  /** Starts the teammate's reply on the task: the run carries on with it. */
  private async handOver(
    request: ReplyRequest,
    agentId: string,
    task: Parameters<ConversationsService['startHandoff']>[2],
  ): Promise<ReplyRequest> {
    const messageId = await this.conversations.startHandoff(
      request.conversationId,
      agentId,
      task,
    );
    return { ...request, messageId };
  }
}
