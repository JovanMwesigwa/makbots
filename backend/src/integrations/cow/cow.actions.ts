import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { Cow, type CowOrderApproval } from './cow.service.js';

/**
 * A CoW Protocol order the user approved: placed from the Privy wallet as
 * approved (the amount, the least to get, how long it's open). The agent
 * must still have access. Runs at most once.
 */
@Injectable()
export class CowActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly cow: Cow,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'cow_place_order',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'cow_place_order',
          ))
        )
          throw new Error(
            'The agent no longer has access to place CoW Protocol orders, so nothing was placed. Calling it again asks the user for access.',
          );
        return {
          placed: await this.cow.place(
            row.requestedForId,
            row.agentId,
            row.input as unknown as CowOrderApproval,
          ),
        };
      },
      { atMostOnce: true },
    );
  }
}
