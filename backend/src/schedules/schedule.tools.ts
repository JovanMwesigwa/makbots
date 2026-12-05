import { Injectable, NotFoundException } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../tools/approvals.service.js';
import { currentReply } from '../tools/reply-context.js';
import { objectSchema } from '../tools/tool-schema.js';
import { UsersService } from '../users/users.service.js';
import { proposalDetail, proposalOf } from './schedule-proposal.js';
import { SchedulesService } from './schedules.service.js';

type Which = { scheduleId: string };

const which = objectSchema<Which>(
  {
    scheduleId: {
      type: 'string',
      description: "The schedule's id, from schedule_list",
      maxLength: 64,
    },
  },
  ['scheduleId'],
);

const NOT_FOUND =
  "There's no schedule with that id. Call schedule_list to see them.";

type ScheduleInput = {
  name: string;
  instruction: string;
  repeat: string;
  runAt?: string;
  time?: string;
  days?: string[];
  dayOfMonth?: number;
  everyMinutes?: number;
};

/**
 * Schedules from the chat. Setting one up: the agent proposes it (what it
 * will do, and when), and the user sees it as a card, changes it if they
 * like, and creates it; nothing runs until they do. Seeing the user's
 * schedules, pausing (which stops a run in progress) and resuming them: at
 * once, as asked. Deleting one: asks first, as it can't be undone.
 */
@Injectable()
@Can.Anyone()
export class ScheduleTools {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly schedules: SchedulesService,
    private readonly users: UsersService,
  ) {}

  @AgentFunction({
    name: 'schedule_create',
    description:
      "Proposes a schedule: something you'll do on your own on a timetable (once, every N minutes, daily, on weekdays, on chosen days, or monthly), in the user's time zone. The user sees it as a card, can change it, and creates it. It answers \"pending\": nothing is scheduled until they do, and you'll be told the outcome. Each run, you're sent `instruction` as a message from the user, in the schedule's own chat, and act on it then with the tools you have: anything that needs approval still asks. Only for a new thing the user asked to happen later or repeatedly: never to stop, pause, resume or delete a schedule (use schedule_list, then schedule_pause, schedule_resume or schedule_delete).",
    inputSchema: objectSchema<ScheduleInput>(
      {
        name: {
          type: 'string',
          description: 'A short name, e.g. "Morning inbox"',
          maxLength: 80,
        },
        instruction: {
          type: 'string',
          description:
            'What you are told each run, written to stand on its own (no one may be there to ask), e.g. "Summarise my unread email and flag anything urgent."',
          maxLength: 2000,
        },
        repeat: {
          type: 'string',
          description: 'How often it runs',
          enum: ['once', 'interval', 'daily', 'weekdays', 'weekly', 'monthly'],
        },
        runAt: {
          type: 'string',
          description:
            'once: when, ISO 8601 with the user\'s offset, e.g. "2026-12-07T08:00:00+01:00"',
          maxLength: 40,
        },
        time: {
          type: 'string',
          description:
            'daily, weekdays, weekly, monthly: the time of day, 24-hour "HH:MM", in the user\'s time zone',
          maxLength: 5,
        },
        days: {
          type: 'array',
          description: 'weekly: the days it runs, e.g. ["mon", "thu"]',
          items: { type: 'string', maxLength: 9 },
          maxItems: 7,
        },
        dayOfMonth: {
          type: 'integer',
          description: 'monthly: the day of the month, 1 to 28',
        },
        everyMinutes: {
          type: 'integer',
          description:
            'interval: every how many minutes, 1 to 10080 (a week); e.g. 30, or 120 for every 2 hours. Its runs are counted from when the user creates it',
        },
      },
      ['name', 'instruction', 'repeat'],
    ),
  })
  async create(input: ScheduleInput, ctx: AgentFunctionContext) {
    const reply = currentReply();
    let proposal;
    try {
      proposal = proposalOf(
        input as unknown as Record<string, unknown>,
        reply.timeZone ?? 'UTC',
      );
    } catch (error) {
      return { error: (error as Error).message };
    }
    return this.approvals.request(reply, {
      toolCallId: ctx.toolCallId,
      toolName: 'schedule_create',
      input: proposal,
      title: 'Create a schedule',
      detail: proposalDetail(proposal),
    });
  }

  @AgentFunction({
    name: 'schedule_list',
    description:
      "The user's schedules (any agent's): each with its id, name, which agent runs it, when (summary), status (active, paused, or done), when it runs next, and whether a run is going now (running). Call it before pausing, resuming or deleting one, to find its id.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  async list() {
    const { user, reply } = await this.caller();
    const rows = await this.schedules.list(user, reply.organisationId);
    return {
      schedules: rows.map((s) => ({
        id: s.id,
        name: s.name,
        agent: s.agent.name,
        summary: s.summary,
        status: s.status,
        next: s.nextRunAt ? when(s.nextRunAt, s.timeZone) : null,
        running:
          s.lastRun?.outcome === 'running' || s.lastRun?.outcome === 'waiting',
        instruction: s.instruction,
      })),
    };
  }

  @AgentFunction({
    name: 'schedule_pause',
    description:
      "Pauses a schedule when the user asks to stop, pause or turn one off: it won't run again until resumed, and a run going now is stopped. Done at once; they can resume it.",
    inputSchema: which,
  })
  async pause({ scheduleId }: Which) {
    const { user, reply } = await this.caller();
    try {
      await this.schedules.stop(
        user,
        reply.organisationId,
        scheduleId,
        reply.conversationId,
      );
      const s = await this.schedules.update(
        user,
        reply.organisationId,
        scheduleId,
        { paused: true },
      );
      return { paused: true, name: s.name };
    } catch (error) {
      return { error: problem(error) };
    }
  }

  @AgentFunction({
    name: 'schedule_resume',
    description:
      'Resumes a paused schedule, when the user asks: it runs on its timetable again. Done at once.',
    inputSchema: which,
  })
  async resume({ scheduleId }: Which) {
    const { user, reply } = await this.caller();
    try {
      const s = await this.schedules.update(
        user,
        reply.organisationId,
        scheduleId,
        { paused: false },
      );
      return {
        resumed: true,
        name: s.name,
        next: s.nextRunAt ? when(s.nextRunAt, s.timeZone) : null,
      };
    } catch (error) {
      return { error: problem(error) };
    }
  }

  @AgentFunction({
    name: 'schedule_delete',
    description:
      'Asks the user to approve deleting a schedule for good (a run going now is stopped too). It answers "pending": nothing is deleted until they approve, and you will be told the outcome. To only stop it for now, use schedule_pause.',
    inputSchema: which,
  })
  async delete({ scheduleId }: Which, ctx: AgentFunctionContext) {
    const { user, reply } = await this.caller();
    const schedule = (
      await this.schedules.list(user, reply.organisationId)
    ).find((s) => s.id === scheduleId);
    if (!schedule) return { error: NOT_FOUND };
    return this.approvals.request(reply, {
      toolCallId: ctx.toolCallId,
      toolName: 'schedule_delete',
      input: { scheduleId, name: schedule.name },
      title: 'Delete a schedule',
      detail: `${schedule.name} · ${schedule.summary}`,
    });
  }

  /** Who the agent is acting for, in this reply. */
  private async caller() {
    const reply = currentReply();
    const user = await this.users.findById(reply.userId);
    if (!user) throw new Error("The user's account is gone.");
    return { user, reply };
  }
}

/** "Mon 7 Dec, 08:00", in the schedule's zone. */
function when(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** What went wrong, for the agent. */
function problem(error: unknown): string {
  if (error instanceof NotFoundException) return NOT_FOUND;
  return error instanceof Error ? error.message : 'Something went wrong.';
}
