import { Injectable } from '@nestjs/common';
import { inngest } from '../inngest/client.js';

/** Starts the Inngest run that waits for a playbook's next time, then runs it. */
export const PLAYBOOK_DUE = 'playbook/due';
/** A playbook changed (edited, paused, deleted): its waiting run is cancelled. */
export const PLAYBOOK_CHANGED = 'playbook/changed';

export interface PlaybookDue {
  playbookId: string;
  /** Playbook.version when this run was planned: stale once it's moved on. */
  version: number;
  /** When it runs (ISO). */
  at: string;
}

/** Hands playbooks to Inngest (the `playbook-run` function). Tests replace this. */
@Injectable()
export class PlaybookQueue {
  async plan(due: PlaybookDue): Promise<void> {
    await inngest.send({
      id: `playbook-${due.playbookId}-${due.version}-${due.at}`,
      name: PLAYBOOK_DUE,
      data: due,
    });
  }

  async changed(playbookId: string, version: number): Promise<void> {
    await inngest.send({
      name: PLAYBOOK_CHANGED,
      data: { playbookId, version },
    });
  }
}
