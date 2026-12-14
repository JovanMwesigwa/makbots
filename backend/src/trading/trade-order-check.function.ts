import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';
import {
  TRADE_ORDER_CHECK,
  TradeOrderQueue,
  type TradeOrderCheck,
} from './trade-order-queue.js';
import { TradeOrdersService } from './trade-orders.service.js';

/**
 * The Inngest function that watches orders (served at /api/inngest, see
 * main.ts): one run per check, which sleeps until it's due, asks the
 * exchange, and plans the next check as a run of its own while the order is
 * still open, so no run outlives Inngest's maximum run length. Once the
 * order closes, the agent says so in its chat (TradeOrdersService.check).
 */
@Injectable()
export class TradeOrderCheckFunction {
  readonly fn;

  constructor(orders: TradeOrdersService, queue: TradeOrderQueue) {
    this.fn = inngest.createFunction(
      {
        id: 'trade-order-check',
        name: 'Trade order check',
        triggers: [{ event: TRADE_ORDER_CHECK }],
        retries: 2,
      },
      async ({ event, step }) => {
        const due = event.data as TradeOrderCheck;
        await step.sleepUntil('wait-until-due', due.at);
        const next = await step.run('check', () => orders.check(due.orderId));
        if (next)
          await step.run('plan-next', () =>
            queue.plan({ orderId: due.orderId, at: next }),
          );
        return { next };
      },
    );
  }
}
