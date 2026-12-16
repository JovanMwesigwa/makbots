import { Injectable } from '@nestjs/common';
import { inngest } from '../../inngest/client.js';
import { PolymarketLive } from './polymarket-live.js';
import {
  nextSettle,
  Polymarket,
  POLYMARKET_SETTLE,
  PolymarketSettleQueue,
  type SettleCheck,
} from './polymarket.service.js';

/**
 * The Inngest function (served at /api/inngest): sleeps until due, settles
 * the user's decided paper and live positions, plans the next check while
 * any are still open.
 */
@Injectable()
export class PolymarketSettleFunction {
  readonly fn;

  constructor(
    polymarket: Polymarket,
    live: PolymarketLive,
    queue: PolymarketSettleQueue,
  ) {
    const liveSettle = (userId: string) => live.settle(userId);
    this.fn = inngest.createFunction(
      {
        id: 'polymarket-settle',
        name: 'Polymarket settle',
        triggers: [{ event: POLYMARKET_SETTLE }],
        // One chain per user: planning twice makes one run.
        concurrency: { key: 'event.data.userId', limit: 1 },
        retries: 1,
      },
      async ({ event, step }) => {
        const due = event.data as SettleCheck;
        await step.sleepUntil('wait-until-due', new Date(due.at));
        const next = await step.run('settle', async () => {
          const paper = await polymarket.settle(due.userId);
          const live = await liveSettle(due.userId);
          return paper ?? (live ? nextSettle() : null);
        });
        if (next)
          await step.run('plan-next', () =>
            queue.plan({ userId: due.userId, at: next }),
          );
        return { next };
      },
    );
  }
}
