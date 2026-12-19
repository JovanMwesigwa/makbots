import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';
import {
  SESSION_TICK,
  SessionQueue,
  type SessionTick,
} from './session-queue.js';
import { TradingSessionsService } from './trading-sessions.service.js';

/**
 * The Inngest functions (served at /api/inngest, see main.ts): a running
 * session's chain of checks (each sleeps until due, checks, and plans the
 * next as a run of its own, so none outlives Inngest's maximum run length),
 * and a sweep every 5 minutes that restarts a chain that broke.
 */
@Injectable()
export class TradingSessionFunction {
  readonly fn;
  readonly sweep;

  constructor(sessions: TradingSessionsService, queue: SessionQueue) {
    this.fn = inngest.createFunction(
      {
        id: 'trading-session-tick',
        name: 'Trading session check',
        triggers: [{ event: SESSION_TICK }],
        // One chain per session: planning twice makes one run.
        concurrency: { key: 'event.data.sessionId', limit: 1 },
        retries: 1,
      },
      async ({ event, step }) => {
        const due = event.data as SessionTick;
        await step.sleepUntil('wait-until-due', due.at);
        const next = await step.run('check', () =>
          sessions.tick(due.sessionId),
        );
        if (next)
          await step.run('plan-next', () =>
            queue.plan({ sessionId: due.sessionId, at: next }),
          );
        return { next };
      },
    );

    this.sweep = inngest.createFunction(
      {
        id: 'trading-session-sweep',
        name: 'Trading session sweep',
        triggers: [{ cron: '*/5 * * * *' }],
        concurrency: { limit: 1 },
        retries: 1,
      },
      async ({ step }) => {
        const running = await step.run('running', () => sessions.running());
        for (const sessionId of running)
          await step.run(`check-${sessionId}`, async () => {
            const next = await sessions.tick(sessionId);
            // The chain's event id is per time, so this restarts it or joins it.
            if (next) await queue.plan({ sessionId, at: next });
            return null;
          });
        return { sessions: running.length };
      },
    );
  }
}
