import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AgentModels } from '../ai/agent-models.service.js';
import {
  ApprovalsService,
  type ApprovalDecision,
  type ApprovalOutput,
} from '../tools/approvals.service.js';
import type { PublicUser } from '../users/users.service.js';
import { AgentReplyService } from './agent-reply.service.js';
import type { ChatMessage, MessageSource } from './chat-history.js';
import { ChatQueue } from './chat-queue.js';
import { ChatRealtime, snapshotOf } from './chat-realtime.js';
import {
  ConversationsService,
  type StartedTurn,
} from './conversations.service.js';

/**
 * How long Stop gives a reply's writer to end it (it checks every 1.5 s)
 * before ending it itself.
 */
const STOP_GRACE_MS = 5_000;

const NOT_STARTED =
  "Couldn't start the agent: the background worker isn't reachable. Try again in a moment.";

/**
 * Chatting with an agent. Sending saves the message and an empty reply, and
 * hands the reply to a background run (Inngest), then answers at once: the
 * reply is written whether or not the browser stays, and the browser watches
 * it grow over Realtime (`token()`).
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly agentModels: AgentModels,
    private readonly conversations: ConversationsService,
    private readonly queue: ChatQueue,
    private readonly replies: AgentReplyService,
    private readonly realtime: ChatRealtime,
    private readonly approvals: ApprovalsService,
  ) {}

  async send(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
    text: string,
    timeZone?: string,
    /** Sent from outside the app (Telegram, Slack): the reply goes back there. */
    via?: MessageSource,
  ): Promise<StartedTurn> {
    const agent = await this.conversations.agentFor(
      user,
      organisationId,
      agentId,
    );
    // No model or no key: a 422 now, rather than a failed reply later.
    await this.agentModels.forAgent(agent.id);
    const turn = await this.conversations.startTurn(
      user,
      organisationId,
      agentId,
      conversationId,
      text,
      via,
    );
    await this.start(conversationId, turn.assistantMessage.id, timeZone, 0);
    await this.realtime.publishRun(conversationId, true).catch(() => undefined);
    return turn;
  }

  /** Writes a failed or stopped reply again. */
  async retry(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
    messageId: string,
    timeZone?: string,
  ): Promise<ChatMessage> {
    const message = await this.conversations.retryTurn(
      user,
      organisationId,
      agentId,
      conversationId,
      messageId,
    );
    await this.start(conversationId, messageId, timeZone, Date.now());
    await this.realtime.publishRun(conversationId, true).catch(() => undefined);
    return message;
  }

  /** Stops the reply being written: here at once, on another server within a couple of seconds. */
  async stop(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ): Promise<void> {
    const { writing, asked, idle } = await this.conversations.requestStop(
      user,
      organisationId,
      agentId,
      conversationId,
    );
    this.replies.stopLocal(writing);
    // A writer that's gone or stuck in a long tool never ends its reply:
    // after giving it time to, Stop ends it itself.
    if (writing.length) this.forceStopLater(conversationId, writing);
    // Waiting on an answer: wake the run, which finds nothing to do and ends.
    for (const messageId of asked)
      await this.queue
        .decided(`stop-${messageId}-${Date.now()}`, messageId)
        .catch((error: unknown) =>
          this.logger.warn(`Couldn't signal a stop: ${String(error)}`),
        );
    if (idle)
      await this.realtime
        .publishRun(conversationId, false)
        .catch(() => undefined);
  }

  private forceStopLater(conversationId: string, messageIds: string[]) {
    setTimeout(() => {
      this.replies
        .forceStop(conversationId, messageIds)
        .catch((error: unknown) =>
          this.logger.warn(`Couldn't end a stopped reply: ${String(error)}`),
        );
    }, STOP_GRACE_MS).unref();
  }

  /**
   * The user's answer to something the agent asked to do. Recorded at once
   * and shown in the reply; the run that's waiting then does it (if
   * approved) and the agent follows up.
   */
  async decide(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<ApprovalOutput> {
    await this.conversations.owned(
      user,
      organisationId,
      agentId,
      conversationId,
    );
    const { approval, messageId, toolCallId } = await this.approvals.decide(
      user,
      conversationId,
      approvalId,
      decision,
    );
    let message = await this.conversations.setToolOutputs(
      messageId,
      new Map([[toolCallId, approval]]),
    );
    // Nothing else it asked is waiting: the run does it now, and the chat
    // stays busy until the run says it's done (ReplyRunner clears this).
    if (message && !(await this.approvals.pending(messageId)))
      message =
        (await this.conversations.setActing(messageId, true)) ?? message;
    if (message) {
      await this.realtime
        .publish(conversationId, snapshotOf(message))
        .catch(() => undefined);
    }
    try {
      await this.queue.decided(approvalId, messageId);
    } catch (error) {
      // The run re-checks the approvals within the hour anyway.
      this.logger.warn(`Couldn't signal a decision: ${String(error)}`);
    }
    return approval;
  }

  /** The browser's access to the conversation's live replies; only for its owner. */
  async token(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    conversationId: string,
  ) {
    await this.conversations.owned(
      user,
      organisationId,
      agentId,
      conversationId,
    );
    return this.realtime.token(conversationId);
  }

  private async start(
    conversationId: string,
    messageId: string,
    timeZone: string | undefined,
    attempt: number,
  ) {
    try {
      await this.queue.enqueue(
        { conversationId, messageId, timeZone },
        attempt,
      );
    } catch (error) {
      this.logger.error(`Couldn't start a reply: ${String(error)}`);
      await this.conversations.finishReply(conversationId, messageId, {
        status: 'FAILED',
        parts: [],
        error: NOT_STARTED,
      });
      throw new ServiceUnavailableException(NOT_STARTED);
    }
  }
}
