import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';
import {
  SCHEDULE_CHANGED,
  SCHEDULE_DUE,
  type ScheduleDue,
} from './schedule-queue.js';
import { SchedulesService } from './schedules.service.js';

/**
 * The Inngest function that runs schedules (served at /api/inngest, see
 * main.ts). One run per time a schedule comes due: it sleeps until then,
 * has the agent do it, and plans the next time as a run of its own, so no
 * run outlives Inngest's maximum run length. Editing, pausing or deleting
 * the schedule cancels the run waiting (`cancelOn`, a newer version), and
 * one that slips through finds its version stale and does nothing.
 */
@Injectable()
export class ScheduleRunFunction {
  readonly fn;

  constructor(schedules: SchedulesService) {
    this.fn = inngest.createFunction(
      {
        id: 'schedule-run',
        name: 'Scheduled agent run',
        triggers: [{ event: SCHEDULE_DUE }],
        cancelOn: [
          {
            event: SCHEDULE_CHANGED,
            if: 'async.data.scheduleId == event.data.scheduleId && async.data.version > event.data.version',
          },
        ],
        retries: 2,
      },
      async ({ event, step }) => {
        const due = event.data as ScheduleDue;
        await step.sleepUntil('wait-until-due', due.at);
        // The agent's reply is its own run (agent-reply): this only starts it.
        const next = await step.run('run', () => schedules.due(due));
        if (next) await step.run('plan-next', () => schedules.plan(next));
        return { next: next?.at ?? null };
      },
    );
  }
}
