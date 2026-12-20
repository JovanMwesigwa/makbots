import { Injectable } from '@nestjs/common';
import { TimersService } from '../timers/timers.service.js';

/** An order's next check on its exchange, on the heartbeat (TradeOrderTimers). */
export const TRADE_ORDER_CHECK = 'trade-order';

export interface TradeOrderCheck {
  orderId: string;
  /** When to check it (ISO). */
  at: string;
}

/**
 * Plans an order's next check (TradeOrderTimers runs it, and each check
 * plans the next while the order is open, so nothing runs once the user has
 * no open orders). Tests replace this to run checks in-process.
 */
@Injectable()
export class TradeOrderQueue {
  constructor(private readonly timers: TimersService) {}

  /** A check of the order at `at`. Planned twice, one check (the earlier). */
  async plan(check: TradeOrderCheck): Promise<void> {
    await this.timers.plan(TRADE_ORDER_CHECK, check.orderId, check.at);
  }
}
