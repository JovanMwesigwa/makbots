import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';

/** Starts the Inngest run that waits for a schedule's next time, then runs it. */
export const SCHEDULE_DUE = 'schedule/due';
/** A schedule changed (edited, paused, deleted): its waiting run is cancelled. */
export const SCHEDULE_CHANGED = 'schedule/changed';

export interface ScheduleDue {
  scheduleId: string;
  /** Schedule.version when this run was planned: stale once it's moved on. */
  version: number;
  /** When it runs (ISO). */
  at: string;
}

/**
 * Hands schedules to Inngest (the `schedule-run` function). Tests replace
 * this to run them in-process.
 */
@Injectable()
export class ScheduleQueue {
  /** Its next run, at `at`. Sent twice, one run (24 h dedupe). */
  async plan(due: ScheduleDue): Promise<void> {
    await inngest.send({
      id: `schedule-${due.scheduleId}-${due.version}-${due.at}`,
      name: SCHEDULE_DUE,
      data: due,
    });
  }

  /** Cancels whatever run is waiting from before `version`. */
  async changed(scheduleId: string, version: number): Promise<void> {
    await inngest.send({
      name: SCHEDULE_CHANGED,
      data: { scheduleId, version },
    });
  }
}
