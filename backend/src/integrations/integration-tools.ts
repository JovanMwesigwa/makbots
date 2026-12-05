import { Injectable } from '@nestjs/common';
import type { AgentFunctionContext } from '@nestjs/ai';
import { NotConnectedError } from './connections/connections.service.js';

/** What the agent asked can't be done as asked (bad times, no such event, a bad address): told to the model. */
export class ToolInputError extends Error {}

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
 * gmail.tools.ts…): what went wrong (not connected, bad input, the API's
 * error) goes back to the model to explain, rather than failing the reply.
 * Whether the call may run at all (the user's grant, else a request for
 * it; a task handed over) is decided before, by ToolPermissions.
 */
@Injectable()
export class IntegrationTools {
  /** `tool` and `ctx` say which call it is (ToolPermissions has checked it). */
  async run<T>(
    _tool: string,
    _ctx: AgentFunctionContext,
    run: () => Promise<T>,
  ) {
    try {
      return await run();
    } catch (error) {
      if (
        error instanceof NotConnectedError ||
        error instanceof ToolInputError ||
        error instanceof IntegrationApiError
      )
        return { error: error.message };
      throw error;
    }
  }
}
