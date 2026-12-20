import { Injectable } from '@nestjs/common';
import { TimersService } from '../../timers/timers.service.js';

/** A user's next settle check, on the heartbeat (PredictionSettleTimers). */
export const PREDICTION_SETTLE = 'prediction-settle';

/** How often open positions are checked for a decided market. */
const SETTLE_EVERY_MS = 15 * 60_000;

/** The next check on a SETTLE_EVERY_MS grid, so two plans (two bets) land on one check. */
export const nextSettle = (now = Date.now()) =>
  (Math.floor(now / SETTLE_EVERY_MS) + 1) * SETTLE_EVERY_MS;

export interface SettleCheck {
  userId: string;
  /** Epoch ms. */
  at: number;
}

/**
 * Plans a user's next settle check (PredictionSettleTimers runs it, and
 * each check plans the next while they have open positions). Tests replace
 * it.
 */
@Injectable()
export class PredictionSettleQueue {
  constructor(private readonly timers: TimersService) {}

  async plan(check: SettleCheck): Promise<void> {
    await this.timers.plan(PREDICTION_SETTLE, check.userId, check.at);
  }
}
