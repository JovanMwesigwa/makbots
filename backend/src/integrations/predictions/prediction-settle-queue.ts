import { Injectable } from '@nestjs/common';
import { inngest } from '../../inngest/client.js';

export const PREDICTION_SETTLE = 'predictions/settle.check';

/** How often open positions are checked for a decided market. */
const SETTLE_EVERY_MS = 15 * 60_000;

/** The next check on a SETTLE_EVERY_MS grid, so two plans (two bets) land on one check (one event id). */
export const nextSettle = (now = Date.now()) =>
  (Math.floor(now / SETTLE_EVERY_MS) + 1) * SETTLE_EVERY_MS;

export interface SettleCheck {
  userId: string;
  /** Epoch ms. */
  at: number;
}

/**
 * Hands settle checks to Inngest (`prediction-settle`): each check plans
 * the next while the user has open positions. Tests replace it.
 */
@Injectable()
export class PredictionSettleQueue {
  async plan(check: SettleCheck): Promise<void> {
    await inngest.send({
      id: `prediction-settle-${check.userId}-${check.at}`,
      name: PREDICTION_SETTLE,
      data: check,
    });
  }
}
