import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';

/** Starts the Inngest run that waits until `at`, then checks the order on its exchange. */
export const TRADE_ORDER_CHECK = 'trade-order/check';

export interface TradeOrderCheck {
  orderId: string;
  /** When to check it (ISO). */
  at: string;
}

/**
 * Hands order checks to Inngest (the `trade-order-check` function): each
 * check plans the next one while the order is open, so nothing runs once
 * the user has no open orders. Tests replace this to run checks in-process.
 */
@Injectable()
export class TradeOrderQueue {
  /** A check of the order at `at`. Sent twice, one run (24 h dedupe). */
  async plan(check: TradeOrderCheck): Promise<void> {
    await inngest.send({
      id: `trade-order-${check.orderId}-${check.at}`,
      name: TRADE_ORDER_CHECK,
      data: check,
    });
  }
}
