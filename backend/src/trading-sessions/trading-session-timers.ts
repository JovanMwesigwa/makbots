import { Injectable } from '@nestjs/common';
import { TimersService } from '../timers/timers.service.js';
import { SESSION_TIMER } from './session-queue.js';
import { TradingSessionsService } from './trading-sessions.service.js';

/** The sweep: every running session is checked at least this often. */
const SWEEP_MS = 5 * 60_000;

/**
 * A running session's checks, on the heartbeat (TimersService): each check
 * says when the next is due, until the session ends. And a sweep every 5
 * minutes that makes every running session due, so one whose timer was lost
 * is picked up again.
 */
@Injectable()
export class TradingSessionTimers {
  constructor(timers: TimersService, sessions: TradingSessionsService) {
    timers.register(SESSION_TIMER, (sessionId) => sessions.tick(sessionId));
    timers.every('trading-session-sweep', SWEEP_MS, async () => {
      for (const sessionId of await sessions.running())
        await timers.plan(SESSION_TIMER, sessionId, new Date());
    });
  }
}
