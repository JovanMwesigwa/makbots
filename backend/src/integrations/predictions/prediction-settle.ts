import { Injectable, Logger } from '@nestjs/common';
import { inngest } from '../../inngest/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PredictionLive } from './prediction-live.js';
import {
  nextSettle,
  PREDICTION_SETTLE,
  PredictionSettleQueue,
  type SettleCheck,
} from './prediction-settle-queue.js';
import { PredictionVenues } from './prediction-venues.js';
import { Predictions } from './predictions.service.js';

/** How often reading the bets (the Bets panel, an agent's positions) may settle them, per user. */
export const SETTLE_ON_READ_MS = 60_000;

/**
 * Settles a user's decided bets on every venue, paper and live, from
 * wherever asks: the settle chain, the sweep, or reading the bets. One run
 * per user at a time in this process, so two callers never redeem the same
 * market twice.
 */
@Injectable()
export class PredictionSettler {
  private readonly logger = new Logger(PredictionSettler.name);
  private readonly running = new Map<string, Promise<number | null>>();
  private readonly readAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly venues: PredictionVenues,
    private readonly predictions: Predictions,
    private readonly live: PredictionLive,
  ) {}

  /** Settles what's decided; returns when to check again, or null with nothing left open. */
  settle(userId: string): Promise<number | null> {
    const running = this.running.get(userId);
    if (running) return running;
    const run = (async () => {
      const paper = await this.predictions.settle(userId);
      const live = await this.live.settle(userId);
      return paper ?? (live ? nextSettle() : null);
    })().finally(() => this.running.delete(userId));
    this.running.set(userId, run);
    return run;
  }

  /**
   * Before the bets are shown: settles any whose market may be decided
   * (its end date passed), at most once a minute per user. Never fails
   * the read: what couldn't settle shows as open, and the sweep retries.
   */
  async beforeRead(userId: string, now = Date.now()): Promise<void> {
    if (now - (this.readAt.get(userId) ?? 0) < SETTLE_ON_READ_MS) return;
    this.readAt.set(userId, now);
    const due = await this.prisma.predictionPosition.count({
      where: {
        userId,
        venue: { in: this.venues.keys() },
        status: 'open',
        OR: [{ endDate: null }, { endDate: { lte: new Date(now) } }],
      },
    });
    if (!due) return;
    await this.settle(userId).catch((error: unknown) =>
      this.logger.warn(`Settling ${userId}'s bets: ${String(error)}`),
    );
  }

  /** Everyone with an open bet, for the sweep. */
  async usersWithOpenBets(): Promise<string[]> {
    const rows = await this.prisma.predictionPosition.findMany({
      where: { venue: { in: this.venues.keys() }, status: 'open' },
      distinct: ['userId'],
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }
}

/**
 * The Inngest functions (served at /api/inngest). `fn`: each user's chain,
 * which sleeps until due, settles their decided paper and live positions,
 * and plans the next check while any are still open. `sweep`: every 15
 * minutes, settles everyone with an open bet, so a chain that broke (an
 * event sent before the function was synced, a failed plan) can't leave
 * bets open after their market is decided.
 */
@Injectable()
export class PredictionSettleFunction {
  readonly fn;
  readonly sweep;

  constructor(settler: PredictionSettler, queue: PredictionSettleQueue) {
    this.fn = inngest.createFunction(
      {
        id: 'prediction-settle',
        name: 'Prediction markets settle',
        triggers: [{ event: PREDICTION_SETTLE }],
        // One chain per user: planning twice makes one run.
        concurrency: { key: 'event.data.userId', limit: 1 },
        retries: 1,
      },
      async ({ event, step }) => {
        const due = event.data as SettleCheck;
        await step.sleepUntil('wait-until-due', new Date(due.at));
        const next = await step.run('settle', () => settler.settle(due.userId));
        if (next)
          await step.run('plan-next', () =>
            queue.plan({ userId: due.userId, at: next }),
          );
        return { next };
      },
    );

    this.sweep = inngest.createFunction(
      {
        id: 'prediction-settle-sweep',
        name: 'Prediction markets settle sweep',
        triggers: [{ cron: '*/15 * * * *' }],
        concurrency: { limit: 1 },
        retries: 1,
      },
      async ({ step }) => {
        const users = await step.run('users', () =>
          settler.usersWithOpenBets(),
        );
        for (const userId of users)
          await step.run(`settle-${userId}`, () =>
            settler.settle(userId).then(() => null),
          );
        return { users: users.length };
      },
    );
  }
}
