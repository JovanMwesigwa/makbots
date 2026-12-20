import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Work due at a time, kept in Postgres (`timers`) and run by a heartbeat:
 * a trading session's next check, a user's position watch, an order check,
 * and the periodic sweeps. In production the heartbeat is the api-worker's
 * Durable Object alarm, every 15 s (POST /internal/heartbeat); locally, an
 * interval here. It replaced Inngest for these, which counted every check
 * against its monthly allowance.
 *
 * A kind's handler checks one thing (a session, a user, an order) and says
 * when it's next due, or null when it's done. A row is claimed while it
 * runs, so a slow check never runs twice at once; a claim that's run out
 * (the process restarted mid-check) makes it due again.
 */

/** When something is next due: a Date, an ISO time or epoch ms. */
export type Due = Date | string | number;

/** Checks one thing; when it's next due, or null when there's nothing more to do. */
export type TimerHandler = (key: string) => Promise<Due | null>;

interface Kind {
  run: TimerHandler;
  /** After a check that threw. */
  retryMs: number;
}

/** How often the heartbeat runs (the Worker's alarm, or the local interval). */
export const HEARTBEAT_MS = 15_000;
/** How long a claim holds: longer than any one check takes. */
const CLAIM_MS = 2 * 60_000;
/** At most this many due at once per heartbeat, the rest next time. */
const BATCH = 50;
/** Checks run side by side. */
const PARALLEL = 4;

const toDate = (due: Due) => (due instanceof Date ? due : new Date(due));

@Injectable()
export class TimersService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TimersService.name);
  private readonly kinds = new Map<string, Kind>();
  /** Periodic jobs: planned on start if they aren't already. */
  private readonly periodic = new Map<string, number>();
  private running: Promise<number> | null = null;
  private interval: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** What runs for a kind: called by the module that owns it. */
  register(kind: string, run: TimerHandler, { retryMs = 60_000 } = {}) {
    this.kinds.set(kind, { run, retryMs });
  }

  /** A job every `everyMs`, on that grid (every 15 minutes: :00, :15…). */
  every(kind: string, everyMs: number, run: () => Promise<void>) {
    this.periodic.set(kind, everyMs);
    this.register(kind, async () => {
      await run();
      return (Math.floor(Date.now() / everyMs) + 1) * everyMs;
    });
  }

  /**
   * Due at `at`. Planned again before it ran, the earlier time is kept
   * (two positions opened: one check); planned by its own run (the next
   * check), the new time is.
   */
  async plan(kind: string, key: string, at: Due): Promise<void> {
    const dueAt = toDate(at);
    await this.prisma.$executeRaw`
      INSERT INTO "timers" ("kind", "key", "due_at") VALUES (${kind}, ${key}, ${dueAt})
      ON CONFLICT ("kind", "key") DO UPDATE SET
        "due_at" = CASE WHEN "timers"."claimed_until" IS NULL
          THEN LEAST("timers"."due_at", EXCLUDED."due_at")
          ELSE EXCLUDED."due_at" END,
        "claimed_until" = NULL`;
  }

  /** Nothing more for it (an order cancelled…). */
  async cancel(kind: string, key: string): Promise<void> {
    await this.prisma.timer.deleteMany({ where: { kind, key } });
  }

  /**
   * One heartbeat: runs everything due. A heartbeat that comes while one is
   * still running joins it instead. How many ran.
   */
  heartbeat(): Promise<number> {
    this.running ??= this.runDue().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runDue(): Promise<number> {
    const now = new Date();
    const until = new Date(now.getTime() + CLAIM_MS);
    const kinds = [...this.kinds.keys()];
    if (!kinds.length) return 0;
    // Claimed in one statement, so a second process (a deploy's overlap)
    // can't take the same rows.
    const due = await this.prisma.$queryRaw<
      { kind: string; key: string; claimed_until: Date }[]
    >`
      UPDATE "timers" SET "claimed_until" = ${until}
      WHERE ("kind", "key") IN (
        SELECT "kind", "key" FROM "timers"
        WHERE "due_at" <= ${now}
          AND ("claimed_until" IS NULL OR "claimed_until" < ${now})
          AND "kind" = ANY(${kinds})
        ORDER BY "due_at"
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "kind", "key", "claimed_until"`;

    let next = 0;
    const worker = async () => {
      for (let item = due[next++]; item; item = due[next++])
        await this.runOne(item.kind, item.key, item.claimed_until);
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return due.length;
  }

  private async runOne(kind: string, key: string, claim: Date) {
    const { run, retryMs } = this.kinds.get(kind)!;
    let after: Due | null;
    try {
      after = await run(key);
    } catch (error) {
      this.logger.warn(`${kind} ${key || ''} failed: ${String(error)}`);
      after = Date.now() + retryMs;
    }
    if (after !== null) return this.plan(kind, key, after);
    // Done: unless it was planned again while it ran.
    await this.prisma.timer.deleteMany({
      where: { kind, key, claimedUntil: claim },
    });
  }

  async onApplicationBootstrap() {
    // The periodic jobs, if they aren't planned yet (each plans its next).
    const now = Date.now();
    for (const [kind, everyMs] of this.periodic)
      await this.prisma.timer.createMany({
        data: {
          kind,
          key: '',
          dueAt: new Date((Math.floor(now / everyMs) + 1) * everyMs),
        },
        skipDuplicates: true,
      });
    // Locally the heartbeat is here; in production the Worker sends it
    // (TIMERS_HEARTBEAT=external). Tests run checks themselves.
    if (process.env.VITEST || process.env.TIMERS_HEARTBEAT === 'external')
      return;
    this.interval = setInterval(() => {
      this.heartbeat().catch((error: unknown) =>
        this.logger.warn(`Heartbeat failed: ${String(error)}`),
      );
    }, HEARTBEAT_MS);
  }

  onApplicationShutdown() {
    if (this.interval) clearInterval(this.interval);
  }
}
