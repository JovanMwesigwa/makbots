import { Injectable } from '@nestjs/common';
import { TimersService } from '../timers/timers.service.js';

/** A running session's next check, on the heartbeat (TradingSessionTimers). */
export const SESSION_TIMER = 'trading-session';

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
 * Plans a session's next check (TradingSessionTimers runs it, and each check
 * plans the next while the session runs). Tests replace it.
 */
@Injectable()
export class SessionQueue {
  constructor(private readonly timers: TimersService) {}

  async plan(tick: SessionTick): Promise<void> {
    await this.timers.plan(SESSION_TIMER, tick.sessionId, tick.at);
  }
}
