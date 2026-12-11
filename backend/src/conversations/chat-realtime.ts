import { Injectable } from '@nestjs/common';
import { realtime, staticSchema } from 'inngest';
import { getSubscriptionToken } from 'inngest/realtime';
import { inngest } from '../inngest/client.js';
import { AgentActivityService } from './agent-activity.js';
import type {
  ChatMessage,
  ChatMessageStatus,
  Handoff,
} from './chat-history.js';

/**
 * A reply as far as it's got: the whole message each time, not a delta, so a
 * browser that subscribes late, misses a message or sees a run retried is
 * right again on the next one (Realtime doesn't replay what was published
 * before a browser subscribed).
 */
export type ReplySnapshot = {
  messageId: string;
  status: ChatMessageStatus;
  parts: unknown[];
  error?: string;
  /** A teammate's reply: who's writing it. */
  agentId?: string;
  /** A reply a teammate was handed: the task. */
  handoff?: Handoff;
  /** The run is doing what the user approved in it (absent: it isn't). */
  acting?: true;
};

/** A conversation's run, started or over. */
export type RunState = { running: boolean };

/** A saved message as a snapshot: all of it, so what it no longer is (acting) goes too. */
export function snapshotOf(message: ChatMessage): ReplySnapshot {
  const m = message.metadata!;
  return {
    messageId: message.id,
    status: m.status,
    parts: message.parts,
    ...(m.error && { error: m.error }),
    ...(m.agentId && { agentId: m.agentId }),
    ...(m.handoff && { handoff: m.handoff }),
    ...(m.acting && { acting: true as const }),
  };
}

/** One channel per conversation: `conversation:<id>`, topic `message`. The client subscribes by this name. */
export const conversationChannel = realtime.channel({
  name: ({ conversationId }: { conversationId: string }) =>
    `conversation:${conversationId}`,
  topics: {
    message: { schema: staticSchema<ReplySnapshot>() },
    /** Whether a run is going (Conversation.runningSince): the chat is running until it says not. */
    run: { schema: staticSchema<RunState>() },
  },
});

/**
 * Live replies over Inngest Realtime (https://www.inngest.com/docs/realtime/overview).
 * Every reply update also updates the agent's activity in the sidebar.
 */
@Injectable()
export class ChatRealtime {
  constructor(private readonly activity: AgentActivityService) {}

  async publish(
    conversationId: string,
    snapshot: ReplySnapshot,
  ): Promise<void> {
    this.activity.changed(conversationId, snapshot);
    await inngest.realtime.publish(
      conversationChannel({ conversationId }).message,
      snapshot,
    );
  }

  /**
   * A reply has started (or a run has started or ended): the sidebar shows
   * the agent working from now, while it's still thinking, not only once
   * its first words or tool call arrive.
   */
  replyStarted(conversationId: string): void {
    this.activity.changed(conversationId);
  }

  /** Tells the chat a run has started, or is over. */
  async publishRun(conversationId: string, running: boolean): Promise<void> {
    this.activity.changed(conversationId);
    await inngest.realtime.publish(
      conversationChannel({ conversationId }).run,
      { running },
    );
  }

  /**
   * A browser's read access to one conversation's channel. Callers check the
   * conversation is the user's first: the token is all the browser needs.
   */
  async token(conversationId: string) {
    const token = await getSubscriptionToken(inngest, {
      channel: conversationChannel({ conversationId }),
      topics: ['message', 'run'],
    });
    if (!token.key) throw new Error('Inngest returned no subscription token');
    return {
      key: token.key,
      apiBaseUrl: token.apiBaseUrl,
      channel: `conversation:${conversationId}`,
      topic: 'message' as const,
    };
  }
}
