import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';

/** The event that starts a background reply. */
export const REPLY_EVENT = 'chat/reply.requested';

/** A decision on an approval an agent asked for (the waiting run carries on). */
export const APPROVAL_EVENT = 'chat/approval.decided';

export interface ReplyRequest {
  conversationId: string;
  /** The reply to write: an ASSISTANT message in STREAMING. */
  messageId: string;
  /** The user's IANA time zone, so the agent knows their date and time. */
  timeZone?: string;
}

/**
 * Hands replies to Inngest (the `agent-reply` function), so they're written
 * whether or not the browser stays open. Tests replace this to run the reply
 * in-process.
 */
@Injectable()
export class ChatQueue {
  async enqueue(request: ReplyRequest, attempt = 0): Promise<void> {
    await inngest.send({
      // Sending the same reply twice starts one run (24 h dedupe).
      id: `reply-${request.messageId}-${attempt}`,
      name: REPLY_EVENT,
      data: request,
    });
  }

  /** Tells the run waiting on the reply that an approval was decided. */
  async decided(approvalId: string, messageId: string): Promise<void> {
    await inngest.send({
      id: `approval-${approvalId}`,
      name: APPROVAL_EVENT,
      data: { approvalId, messageId },
    });
  }
}
