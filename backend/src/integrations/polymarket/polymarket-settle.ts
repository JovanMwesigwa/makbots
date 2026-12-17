import { Injectable, Logger } from '@nestjs/common';
import { inngest } from '../../inngest/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PolymarketLive } from './polymarket-live.js';
import {
  nextSettle,
  Polymarket,
  POLYMARKET_SETTLE,
  PolymarketSettleQueue,
  VENUE,
  type SettleCheck,
} from './polymarket.service.js';

/** How often reading the bets (the Bets panel, an agent's positions) may settle them, per user. */
export const SETTLE_ON_READ_MS = 60_000;

/**
 * Settles a user's decided bets, paper and live, from wherever asks: the
 * settle chain, the sweep, or reading the bets. One run per user at a
 * time in this process, so two callers never redeem the same market twice.
 */
@Injectable()
export class PolymarketSettler {
  private readonly logger = new Logger(PolymarketSettler.name);
  private readonly running = new Map<string, Promise<number | null>>();
  private readonly readAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly polymarket: Polymarket,
    private readonly live: PolymarketLive,
  ) {}

  /** Settles what's decided; returns when to check again, or null with nothing left open. */
  settle(userId: string): Promise<number | null> {
    const running = this.running.get(userId);
    if (running) return running;
    const run = (async () => {
      const paper = await this.polymarket.settle(userId);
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
        venue: VENUE,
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
      where: { venue: VENUE, status: 'open' },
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
export class PolymarketSettleFunction {
  readonly fn;
  readonly sweep;

  constructor(settler: PolymarketSettler, queue: PolymarketSettleQueue) {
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
        id: 'polymarket-settle-sweep',
        name: 'Polymarket settle sweep',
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
