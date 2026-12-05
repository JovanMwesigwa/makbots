import { AsyncLocalStorage } from 'node:async_hooks';

/** The reply an agent function is called from: whose conversation, which message. */
export interface ReplyContext {
  organisationId: string;
  agentId: string;
  conversationId: string;
  /** The reply being written (tool parts land in it). */
  messageId: string;
  /** The conversation's user: who the agent acts for, and who approves. */
  userId: string;
  /** The user's IANA time zone (their browser's), for times in what they're asked to approve. */
  timeZone?: string;
  /**
   * Set once this reply hands its task to a teammate (hand_off, or a
   * handover instead of asking for access): the teammate does the rest, so
   * the agent's further calls are turned away (see handedOver()).
   */
  handedTo?: string;
}

/**
 * Set around a reply's model call (AgentReplyService), read by agent
 * functions: `@nestjs/ai` hands them the caller's user, not the conversation.
 */
export const replyContext = new AsyncLocalStorage<ReplyContext>();

/** What a call answers once the reply has handed its task over: stop, the teammate has it. The chat doesn't show it. */
export interface HandedOver {
  handedOver: true;
  note: string;
}

/** The answer to any further call once this reply has handed its task to a teammate, else null. */
export function handedOver(): HandedOver | null {
  const { handedTo } = currentReply();
  if (!handedTo) return null;
  return {
    handedOver: true,
    note: `You've handed this task to ${handedTo}, who is doing it now. Don't call any more tools: end your reply with one short sentence saying ${handedTo} is taking over.`,
  };
}

export function currentReply(): ReplyContext {
  const ctx = replyContext.getStore();
  if (!ctx) throw new Error('Agent tools run only inside a reply');
  return ctx;
}
