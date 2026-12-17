import { Injectable } from '@nestjs/common';
import type { AgentFunctionContext } from '@nestjs/ai';
import { NotConnectedError } from './connections/connections.service.js';
import { AccessTools } from './grants/access.tools.js';

/** What the agent asked can't be done as asked (bad times, no such event, a bad address): told to the model. */
export class ToolInputError extends Error {}

/**
 * The call needs access the agent hasn't got on an app (another venue, the
 * wallet): rather than telling the user, the chat asks them, with a card
 * to give it (or to connect the app first). `permissions` are the app's
 * permission keys; left out, the one that has `tool`, else the app's first.
 * `reason` is a sentence the user reads on the card (and the message where
 * there's no chat to ask in, e.g. a card's own button).
 */
export class NeedsAccessError extends ToolInputError {
  constructor(
    readonly integration: string,
    readonly reason: string,
    readonly need: { tool?: string; permissions?: string[] } = {},
  ) {
    super(reason);
  }
}

/**
 * The app is connected, but the user's account on it isn't set up for this
 * yet (their Polymarket account, a Limitless account for live bets): the
 * chat asks them to set it up there and then (request_setup).
 */
export class NeedsSetupError extends ToolInputError {
  constructor(
    readonly integration: string,
    readonly reason: string,
  ) {
    super(reason);
  }
}

/** An app's API answered with an error; its message is for the model. */
export class IntegrationApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * How every integration's agent functions run (google-calendar.tools.ts,
 * gmail.tools.ts…): what went wrong (bad input, the API's error) goes back
 * to the model to explain, rather than failing the reply. What the user
 * can fix (an app not connected, access not given, an account not set up)
 * becomes a card asking them to, there in the chat, and the agent carries
 * on once they have. Whether the call may run at all (the user's grant,
 * else a request for it; a task handed over) is decided before, by
 * ToolPermissions.
 */
@Injectable()
export class IntegrationTools {
  constructor(private readonly access: AccessTools) {}

  /** `tool` and `ctx` say which call it is (ToolPermissions has checked it). */
  async run<T>(tool: string, ctx: AgentFunctionContext, run: () => Promise<T>) {
    try {
      return await run();
    } catch (error) {
      if (error instanceof NeedsAccessError)
        return this.access.forIntegration(
          ctx.toolCallId,
          error.integration,
          error.reason,
          error.need,
        );
      if (error instanceof NeedsSetupError)
        return this.access.askSetup(
          ctx.toolCallId,
          error.integration,
          error.reason,
        );
      if (error instanceof NotConnectedError)
        return this.access.forProvider(ctx.toolCallId, tool, error.provider);
      if (
        error instanceof ToolInputError ||
        error instanceof IntegrationApiError
      )
        return { error: error.message };
      throw error;
    }
  }
}
