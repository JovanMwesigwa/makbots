import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../tools/approvals.service.js';
import { UsersService } from '../users/users.service.js';
import {
  proposalDetail,
  proposalOf,
  type ScheduleProposal,
} from './schedule-proposal.js';
import { SchedulesService } from './schedules.service.js';

/**
 * What the chat's schedule requests do once the user approves them. A
 * schedule proposed (schedule_create): made, theirs, for the agent that
 * proposed it, as they left it on the card. A deletion (schedule_delete):
 * its run in progress stopped, and the schedule gone. Each once only.
 */
@Injectable()
export class ScheduleActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly schedules: SchedulesService,
    private readonly users: UsersService,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'schedule_create',
      async (row) => {
        const user = await this.users.findById(row.requestedForId);
        if (!user) throw new Error("The user's account is gone.");
        const stored = row.input as unknown as ScheduleProposal;
        // Checked again: a one-off's time may have passed while it waited.
        const proposal = proposalOf(
          stored as unknown as Record<string, unknown>,
          stored.timeZone,
        );
        const schedule = await this.schedules.create(user, row.organisationId, {
          agentId: row.agentId,
          ...proposal,
        });
        return {
          scheduleId: schedule.id,
          name: schedule.name,
          summary: schedule.summary,
          nextRunAt: schedule.nextRunAt,
        };
      },
      {
        atMostOnce: true,
        // The card's fields, as the user changed them; its zone stays.
        edit: (row, { input }) => {
          if (!input) throw new Error("This can't be changed that way.");
          const stored = row.input as unknown as ScheduleProposal;
          const proposal = proposalOf({ ...stored, ...input }, stored.timeZone);
          return { input: proposal, detail: proposalDetail(proposal) };
        },
      },
    );
    this.approvals.registerExternal(
      'schedule_delete',
      async (row) => {
        const user = await this.users.findById(row.requestedForId);
        if (!user) throw new Error("The user's account is gone.");
        const { scheduleId, name } = row.input as {
          scheduleId: string;
          name: string;
        };
        await this.schedules.stop(
          user,
          row.organisationId,
          scheduleId,
          row.conversationId,
        );
        await this.schedules.remove(user, row.organisationId, scheduleId);
        return { deleted: true, name };
      },
      { atMostOnce: true },
    );
  }
}
