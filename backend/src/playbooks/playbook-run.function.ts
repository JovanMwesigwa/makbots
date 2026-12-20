import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';
import {
  PLAYBOOK_CHANGED,
  PLAYBOOK_DUE,
  type PlaybookDue,
} from './playbook-queue.js';
import { TimersService } from '../timers/timers.service.js';
import { PlaybooksService } from './playbooks.service.js';

/**
 * The Inngest function that runs playbooks (served at /api/inngest, see
 * main.ts), as schedule-run does schedules: one run per time a playbook
 * comes due, which plans the next as a run of its own. A change cancels the
 * run waiting (`cancelOn`), and one that slips through finds its version stale.
 */
@Injectable()
export class PlaybookRunFunction {
  readonly fn;

  constructor(playbooks: PlaybooksService, timers: TimersService) {
    this.fn = inngest.createFunction(
      {
        id: 'playbook-run',
        name: 'Playbook run',
        triggers: [{ event: PLAYBOOK_DUE }],
        cancelOn: [
          {
            event: PLAYBOOK_CHANGED,
            if: 'async.data.playbookId == event.data.playbookId && async.data.version > event.data.version',
          },
        ],
        retries: 2,
      },
      async ({ event, step }) => {
        const due = event.data as PlaybookDue;
        await step.sleepUntil('wait-until-due', due.at);
        const next = await step.run('run', () => playbooks.due(due));
        if (next) await step.run('plan-next', () => playbooks.plan(next));
        return { next: next?.at ?? null };
      },
    );

    // Every 15 minutes, on the heartbeat (not an Inngest cron, which counted
    // against its allowance): restarts a playbook whose chain broke.
    timers.every('playbook-sweep', 15 * 60_000, async () => {
      await playbooks.sweep();
    });
  }
}
