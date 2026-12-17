import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';
import {
  PLAYBOOK_CHANGED,
  PLAYBOOK_DUE,
  type PlaybookDue,
} from './playbook-queue.js';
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
  /** Every 15 minutes: playbooks whose runs stopped coming start again. */
  readonly sweep;

  constructor(playbooks: PlaybooksService) {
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

    this.sweep = inngest.createFunction(
      {
        id: 'playbook-sweep',
        name: 'Playbook sweep',
        triggers: [{ cron: '*/15 * * * *' }],
        concurrency: { limit: 1 },
        retries: 1,
      },
      async ({ step }) => ({
        restarted: await step.run('sweep', () => playbooks.sweep()),
      }),
    );
  }
}
