import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TimersService } from '../timers/timers.service.js';

/** Days of chat history kept when CHAT_KEEP_DAYS isn't set (1 during the beta). */
export const DEFAULT_KEEP_DAYS = 1;

/** How many days of chat history are kept (env CHAT_KEEP_DAYS, a positive number): older is deleted. */
export function chatKeepDays(): number {
  const days = Number(process.env.CHAT_KEEP_DAYS);
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_KEEP_DAYS;
}
/** How often the cleanup runs, on the heartbeat. */
const EVERY_MS = 6 * 60 * 60_000;
/** Rows deleted per statement, so no one delete holds the tables for long. */
const BATCH = 1000;
/** Stops starting batches after this, well inside the heartbeat's 2-minute claim; the rest waits for the next run. */
const BUDGET_MS = 60_000;

const DAY_MS = 24 * 60 * 60_000;

/** What one run deleted, per table. */
export type Cleaned = Record<string, number>;

/**
 * Keeps the database from growing without end (the free Postgres plan is
 * small): every 6 hours, on the heartbeat, it deletes
 *
 * - chat messages older than chatKeepDays() (their approvals go with them),
 *   and what only pointed at those messages: teammates' task hand-overs and
 *   schedules' runs from then. Conversations, trading sessions and their
 *   results stay.
 * - playbook events older than that too.
 * - expired desktop sign-in codes (minutes-long hand-overs, not sessions).
 *
 * Sign-in tokens are left alone on purpose: nobody is signed out by it.
 *
 * Postgres reuses the space freed; the database's size on disk only drops
 * after a VACUUM FULL, run by hand if ever needed.
 */
@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    timers: TimersService,
  ) {
    timers.every('cleanup', EVERY_MS, async () => {
      await this.run();
    });
  }

  /** One run: what it deleted. */
  async run(now = new Date()): Promise<Cleaned> {
    const deadline = Date.now() + BUDGET_MS;
    const cutoff = new Date(now.getTime() - chatKeepDays() * DAY_MS);
    const cleaned: Cleaned = {};
    const jobs: [string, Prisma.Sql][] = [
      ['messages', Prisma.sql`created_at < ${cutoff}`],
      ['agent_tasks', Prisma.sql`created_at < ${cutoff}`],
      ['schedule_runs', Prisma.sql`created_at < ${cutoff}`],
      ['playbook_events', Prisma.sql`created_at < ${cutoff}`],
      ['desktop_sign_ins', Prisma.sql`expires_at < ${now}`],
    ];
    for (const [table, where] of jobs) {
      const count = await this.drain(table, where, deadline);
      if (count) cleaned[table] = count;
    }
    if (Object.keys(cleaned).length)
      this.logger.log(`Cleaned up ${JSON.stringify(cleaned)}`);
    return cleaned;
  }

  /** Deletes a table's rows matching `where`, a batch at a time, until none are left or time's up. */
  private async drain(
    table: string,
    where: Prisma.Sql,
    deadline: number,
  ): Promise<number> {
    const name = Prisma.raw(`"${table}"`);
    let total = 0;
    while (Date.now() < deadline) {
      const count = await this.prisma.$executeRaw`
        DELETE FROM ${name} WHERE id IN (
          SELECT id FROM ${name} WHERE ${where} LIMIT ${BATCH})`;
      total += count;
      if (count < BATCH) break;
    }
    return total;
  }
}
