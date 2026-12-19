import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';

export const SESSION_TICK = 'trading-session/tick';

/** How often a running session is checked: stops, its loss limit, its end, its rounds. */
export const SESSION_TICK_MS = 15_000;
/** After a check that failed (the exchange unreachable). */
export const SESSION_RETRY_MS = 60_000;

export interface SessionTick {
  sessionId: string;
  /** When, as an ISO time. */
  at: string;
}

/** On a SESSION_TICK_MS grid, so planning twice lands on one check. */
export const nextSessionTick = (now = Date.now(), every = SESSION_TICK_MS) =>
  new Date((Math.floor(now / every) + 1) * every).toISOString();

/**
 * Hands a session's checks to Inngest (`trading-session-tick`): each check
 * plans the next while the session runs. Tests replace it.
 */
@Injectable()
export class SessionQueue {
  async plan(tick: SessionTick): Promise<void> {
    await inngest.send({
      id: `trading-session-${tick.sessionId}-${tick.at}`,
      name: SESSION_TICK,
      data: tick,
    });
  }
}
