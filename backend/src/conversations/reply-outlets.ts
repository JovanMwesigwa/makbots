import { Injectable, Logger } from '@nestjs/common';

/** A reply finished being written (each round: the first reply, follow-ups, a teammate's). */
export interface WrittenTo {
  conversationId: string;
  messageId: string;
}

export type ReplyOutlet = (reply: WrittenTo) => Promise<void>;

/**
 * Where else a finished reply goes, besides the chat: a channel the user
 * talks to the agent from (Telegram) registers here and sends it on. Run
 * once per reply, as a step of its run; one failing doesn't stop the others.
 */
@Injectable()
export class ReplyOutlets {
  private readonly logger = new Logger(ReplyOutlets.name);
  private readonly outlets: ReplyOutlet[] = [];

  register(outlet: ReplyOutlet): void {
    this.outlets.push(outlet);
  }

  async written(reply: WrittenTo): Promise<void> {
    for (const outlet of this.outlets) {
      await outlet(reply).catch((error: unknown) =>
        this.logger.warn(`Couldn't send a reply on: ${String(error)}`),
      );
    }
  }
}
