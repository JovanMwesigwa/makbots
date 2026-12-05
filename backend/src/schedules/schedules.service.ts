import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { ChatService } from '../conversations/chat.service.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { ApprovalStatus, MessageStatus } from '../generated/prisma/enums.js';
import type { Schedule, ScheduleRun } from '../generated/prisma/client.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import type {
  CreateScheduleDto,
  UpdateScheduleDto,
} from './dto/schedule.dto.js';
import { ScheduleQueue, type ScheduleDue } from './schedule-queue.js';
import {
  describeTiming,
  nextRun,
  timingProblem,
  type Timing,
} from './schedule-timing.js';

/** Schedules a user may have in one organisation. */
const MAX_SCHEDULES = 50;
/** Runs in a row that fail before a schedule pauses itself. */
const FAILS_TO_PAUSE = 3;

/** How a run went: from its reply, once it started. */
export type RunOutcome =
  'running' | 'waiting' | 'done' | 'failed' | 'stopped' | 'skipped';

export interface RunView {
  id: string;
  at: string;
  manual: boolean;
  outcome: RunOutcome;
  /** Why it was skipped or couldn't start. */
  note: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AGENT = { select: { id: true, name: true, avatar: true, role: true } };
type WithAgent = Schedule & {
  agent: { id: string; name: string; avatar: string | null; role: string };
};

/**
 * Schedules: what an agent does on a timetable for the user who set it up.
 * Each is the user's own, in one organisation, run with their accounts: a
 * run sends its instruction to the agent in the schedule's conversation, as
 * the user would (ChatService), so it asks for approval as any message does.
 * Inngest runs them (ScheduleRunFunction): each change plans the next run,
 * and cancels the one planned before.
 */
@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly conversations: ConversationsService,
    private readonly chat: ChatService,
    private readonly users: UsersService,
    private readonly queue: ScheduleQueue,
  ) {}

  /** The user's schedules in the organisation, soonest first, then the rest. */
  async list(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const rows = await this.prisma.schedule.findMany({
      where: { userId: user.id, organisationId },
      include: { agent: AGENT },
      orderBy: [
        { nextRunAt: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
    });
    const last = await this.lastRuns(rows.map((r) => r.id));
    return rows.map((r) => this.view(r, last.get(r.id) ?? null));
  }

  async create(
    user: PublicUser,
    organisationId: string,
    dto: CreateScheduleDto,
  ) {
    await this.conversations.agentFor(user, organisationId, dto.agentId);
    const count = await this.prisma.schedule.count({
      where: { userId: user.id, organisationId },
    });
    if (count >= MAX_SCHEDULES)
      throw new BadRequestException(
        `You can have up to ${MAX_SCHEDULES} schedules. Delete one first.`,
      );
    const now = new Date();
    // An interval's runs are counted from now.
    const timing = timingOf(dto, now);
    const next = this.checked(timing, now);
    const row = await this.prisma.schedule.create({
      data: {
        organisationId,
        userId: user.id,
        agentId: dto.agentId,
        name: dto.name.trim(),
        instruction: dto.instruction.trim(),
        ...stored(timing),
        nextRunAt: next,
      },
      include: { agent: AGENT },
    });
    try {
      await this.plan({
        scheduleId: row.id,
        version: row.version,
        at: next.toISOString(),
      });
    } catch (error) {
      // Never to run: not kept.
      await this.prisma.schedule.delete({ where: { id: row.id } });
      throw error;
    }
    return this.view(row, null);
  }

  async update(
    user: PublicUser,
    organisationId: string,
    id: string,
    dto: UpdateScheduleDto,
  ) {
    const current = await this.owned(user, organisationId, id);
    if (dto.agentId && dto.agentId !== current.agentId)
      await this.conversations.agentFor(user, organisationId, dto.agentId);
    const timingChanged = [
      'repeat',
      'runAt',
      'time',
      'days',
      'dayOfMonth',
      'everyMinutes',
      'timeZone',
    ].some((k) => dto[k as keyof UpdateScheduleDto] !== undefined);
    const now = new Date();
    const timing = timingOf(
      {
        repeat: dto.repeat ?? current.repeat,
        runAt: dto.runAt ?? current.runAt?.toISOString(),
        time: dto.time ?? current.time ?? undefined,
        days: dto.days ?? current.days,
        dayOfMonth: dto.dayOfMonth ?? current.dayOfMonth ?? undefined,
        everyMinutes: dto.everyMinutes ?? current.everyMinutes ?? undefined,
        timeZone: dto.timeZone ?? current.timeZone,
      },
      // A new timetable counts an interval's runs from now; else as it was.
      timingChanged ? now : current.runAt,
    );
    const paused = dto.paused ?? current.paused;
    let nextRunAt = current.nextRunAt;
    if (timingChanged) {
      // Checked even while paused: it's what runs once it's going again.
      const next = this.checked(timing, now);
      nextRunAt = paused ? null : next;
    } else if (paused) nextRunAt = null;
    // Going again: from now. A one-off whose time has passed stays done.
    else if (current.paused) nextRunAt = nextRun(timing, now);
    const row = await this.prisma.schedule.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.instruction !== undefined && {
          instruction: dto.instruction.trim(),
        }),
        ...(dto.agentId &&
          dto.agentId !== current.agentId && {
            agentId: dto.agentId,
            // The old conversation is the old agent's: the new one starts its own.
            conversationId: randomUUID(),
          }),
        ...stored(timing),
        paused,
        pausedReason: null,
        nextRunAt,
        version: { increment: 1 },
      },
      include: { agent: AGENT },
    });
    // The run waiting for the old timetable goes; the new one is planned.
    try {
      await this.queue.changed(id, row.version);
      if (nextRunAt)
        await this.plan({
          scheduleId: id,
          version: row.version,
          at: nextRunAt.toISOString(),
        });
    } catch (error) {
      // Not planned: paused, with why, rather than showing a run that won't come.
      await this.prisma.schedule.update({
        where: { id },
        data: {
          paused: true,
          nextRunAt: null,
          pausedReason: "Couldn't be scheduled. Resume it to try again.",
          version: { increment: 1 },
        },
      });
      throw error instanceof HttpException
        ? error
        : new ServiceUnavailableException(
            "Couldn't reach the scheduler. Try again in a moment.",
          );
    }
    const last = await this.lastRuns([id]);
    return this.view(row, last.get(id) ?? null);
  }

  async remove(user: PublicUser, organisationId: string, id: string) {
    const schedule = await this.owned(user, organisationId, id);
    // Its conversation stays, with what its runs did.
    await this.prisma.schedule.delete({ where: { id } });
    await this.queue.changed(id, schedule.version + 1);
  }

  /**
   * Stops its run in progress, if one is: its timetable stays as it was.
   * Not when asked from that run itself (`from`, its conversation): the
   * agent pausing its own schedule finishes its reply.
   */
  async stop(
    user: PublicUser,
    organisationId: string,
    id: string,
    from?: string,
  ) {
    const schedule = await this.owned(user, organisationId, id);
    if (schedule.conversationId === from) return;
    // Nothing going (or it has never run, and has no chat yet).
    const outcome = (await this.lastRuns([id])).get(id)?.outcome;
    if (outcome !== 'running' && outcome !== 'waiting') return;
    await this.chat.stop(
      user,
      organisationId,
      schedule.agentId,
      schedule.conversationId,
    );
  }

  /** Runs it now, whatever its timetable: its next run stays as it was. */
  async runNow(user: PublicUser, organisationId: string, id: string) {
    const schedule = await this.owned(user, organisationId, id);
    const run = await this.start(schedule, true);
    const [view] = await this.runViews([run]);
    return view;
  }

  /** Its latest runs, newest first. */
  async runs(user: PublicUser, organisationId: string, id: string) {
    await this.owned(user, organisationId, id);
    const runs = await this.prisma.scheduleRun.findMany({
      where: { scheduleId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return this.runViews(runs);
  }

  /**
   * A planned run has come due (ScheduleRunFunction): the agent does it,
   * unless the schedule has changed since, and the next time is answered,
   * to plan. One that has failed every time lately pauses instead.
   */
  async due(due: ScheduleDue): Promise<ScheduleDue | null> {
    const schedule = await this.prisma.schedule.findUnique({
      where: { id: due.scheduleId },
    });
    if (!schedule || schedule.paused || schedule.version !== due.version)
      return null;
    if (await this.keepsFailing(schedule.id)) {
      await this.prisma.schedule.update({
        where: { id: schedule.id },
        data: {
          paused: true,
          nextRunAt: null,
          pausedReason: `Paused after ${FAILS_TO_PAUSE} failed runs in a row.`,
          version: { increment: 1 },
        },
      });
      return null;
    }
    await this.start(schedule, false);
    // From its own time: a run that started late doesn't shift the timetable.
    const at = new Date(due.at);
    const next = nextRun(schedule, at > new Date() ? at : new Date());
    await this.prisma.schedule.updateMany({
      where: { id: schedule.id, version: due.version },
      data: { nextRunAt: next },
    });
    return next
      ? {
          scheduleId: schedule.id,
          version: due.version,
          at: next.toISOString(),
        }
      : null;
  }

  /** Hands a run to Inngest; a schedule that can't be planned is paused, not lost. */
  async plan(due: ScheduleDue): Promise<void> {
    try {
      await this.queue.plan(due);
    } catch (error) {
      this.logger.warn(
        `Couldn't plan schedule ${due.scheduleId}: ${String(error)}`,
      );
      throw new ServiceUnavailableException(
        "Couldn't reach the scheduler. Try again in a moment.",
      );
    }
  }

  /** Sends its instruction to the agent, as its user; recorded however it goes. */
  private async start(
    schedule: Schedule,
    manual: boolean,
  ): Promise<ScheduleRun> {
    const record = (
      status: 'started' | 'skipped' | 'failed',
      extra: { messageId?: string; note?: string } = {},
    ) =>
      this.prisma.$transaction(async (tx) => {
        await tx.schedule.update({
          where: { id: schedule.id },
          data: { lastRunAt: new Date() },
        });
        return tx.scheduleRun.create({
          data: { scheduleId: schedule.id, status, manual, ...extra },
        });
      });
    const user = await this.users.findById(schedule.userId);
    if (!user)
      return record('failed', { note: "Its owner's account is gone." });
    try {
      const turn = await this.chat.send(
        user,
        schedule.organisationId,
        schedule.agentId,
        schedule.conversationId,
        schedule.instruction,
        schedule.timeZone,
      );
      // Named after the schedule, not its instruction.
      await this.prisma.conversation.update({
        where: { id: schedule.conversationId },
        data: { title: schedule.name },
      });
      return record('started', { messageId: turn.assistantMessage.id });
    } catch (error) {
      if (error instanceof ConflictException)
        return record('skipped', {
          note: 'The agent was still busy with this schedule.',
        });
      return record('failed', {
        note:
          error instanceof HttpException
            ? error.message
            : "Couldn't start the run.",
      });
    }
  }

  /** Whether its last few runs all failed: it pauses rather than fail again. */
  private async keepsFailing(scheduleId: string): Promise<boolean> {
    const runs = await this.prisma.scheduleRun.findMany({
      where: { scheduleId },
      orderBy: { createdAt: 'desc' },
      take: FAILS_TO_PAUSE,
    });
    if (runs.length < FAILS_TO_PAUSE) return false;
    const views = await this.runViews(runs);
    return views.every((r) => r.outcome === 'failed');
  }

  /** What's due when: refused if it would never run. */
  private checked(timing: Timing, now: Date): Date {
    const problem = timingProblem(timing);
    if (problem) throw new BadRequestException(problem);
    const next = nextRun(timing, now);
    if (!next) throw new BadRequestException('Pick a time in the future.');
    return next;
  }

  private async owned(user: PublicUser, organisationId: string, id: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const schedule = UUID.test(id)
      ? await this.prisma.schedule.findFirst({
          where: { id, userId: user.id, organisationId },
        })
      : null;
    if (!schedule) throw new NotFoundException('Schedule not found');
    return schedule;
  }

  private async lastRuns(ids: string[]): Promise<Map<string, RunView>> {
    if (!ids.length) return new Map();
    const runs = await this.prisma.scheduleRun.findMany({
      where: { scheduleId: { in: ids } },
      orderBy: { createdAt: 'desc' },
      distinct: ['scheduleId'],
    });
    const views = await this.runViews(runs);
    return new Map(runs.map((r, i) => [r.scheduleId, views[i]]));
  }

  /** Runs as shown: a started one goes as its reply went. */
  private async runViews(runs: ScheduleRun[]): Promise<RunView[]> {
    const ids = runs.flatMap((r) => (r.messageId ? [r.messageId] : []));
    const [messages, asking] = ids.length
      ? await Promise.all([
          this.prisma.message.findMany({
            where: { id: { in: ids } },
            select: { id: true, status: true },
          }),
          this.prisma.toolApproval.findMany({
            where: { messageId: { in: ids }, status: ApprovalStatus.PENDING },
            select: { messageId: true },
          }),
        ])
      : [[], []];
    const status = new Map(messages.map((m) => [m.id, m.status]));
    const waiting = new Set(asking.map((a) => a.messageId));
    return runs.map((r) => {
      let outcome: RunOutcome = r.status === 'skipped' ? 'skipped' : 'failed';
      if (r.status === 'started' && r.messageId) {
        const s = status.get(r.messageId);
        outcome = waiting.has(r.messageId)
          ? 'waiting'
          : s === MessageStatus.STREAMING
            ? 'running'
            : s === MessageStatus.FAILED
              ? 'failed'
              : s === MessageStatus.STOPPED
                ? 'stopped'
                : 'done';
      }
      return {
        id: r.id,
        at: r.createdAt.toISOString(),
        manual: r.manual,
        outcome,
        note: r.note,
      };
    });
  }

  private view(row: WithAgent, lastRun: RunView | null) {
    return {
      id: row.id,
      name: row.name,
      instruction: row.instruction,
      agent: row.agent,
      repeat: row.repeat,
      runAt: row.runAt?.toISOString() ?? null,
      time: row.time,
      days: row.days,
      dayOfMonth: row.dayOfMonth,
      everyMinutes: row.everyMinutes,
      timeZone: row.timeZone,
      /** "Weekdays at 08:00". */
      summary: describeTiming(row),
      /** active, paused, or done (a one-off that ran). */
      status: row.paused ? 'paused' : row.nextRunAt ? 'active' : 'done',
      pausedReason: row.pausedReason,
      nextRunAt: row.nextRunAt?.toISOString() ?? null,
      lastRun,
      /** Where its runs are, once it has run. */
      conversationId: lastRun ? row.conversationId : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

/**
 * The timing a request describes, with only what its kind of repeat uses.
 * An interval's runs are counted from `start`.
 */
function timingOf(
  dto: {
    repeat: string;
    runAt?: string;
    time?: string;
    days?: number[];
    dayOfMonth?: number;
    everyMinutes?: number;
    timeZone: string;
  },
  start?: Date | null,
): Timing {
  const r = dto.repeat;
  return {
    repeat: r,
    runAt:
      r === 'once' && dto.runAt
        ? new Date(dto.runAt)
        : r === 'interval'
          ? (start ?? null)
          : null,
    time: r === 'once' || r === 'interval' ? null : (dto.time ?? null),
    days: r === 'weekly' ? (dto.days ?? []) : [],
    dayOfMonth: r === 'monthly' ? (dto.dayOfMonth ?? null) : null,
    everyMinutes: r === 'interval' ? (dto.everyMinutes ?? null) : null,
    timeZone: dto.timeZone,
  };
}

function stored(t: Timing) {
  return {
    repeat: t.repeat,
    runAt: t.runAt ?? null,
    time: t.time ?? null,
    days: t.days ?? [],
    dayOfMonth: t.dayOfMonth ?? null,
    everyMinutes: t.everyMinutes ?? null,
    timeZone: t.timeZone,
  };
}
