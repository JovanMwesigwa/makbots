import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import {
  AaveService,
  type LendingApproval,
  type LendingKind,
} from './aave.service.js';

/**
 * What an Aave action (supplying, withdrawing, borrowing, repaying) does once the user approves it, for the
 * person who was asked (requestedFor), registered with ApprovalsService:
 * made with the wallet's key, after the same checks. The agent must still
 * have access. A transaction can't be made safe to repeat, so each runs at
 * most once, and never without asking (no "Always allow").
 */
@Injectable()
export class AaveActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly aave: AaveService,
  ) {}

  onModuleInit() {
    // The tool, what it does, and what its result is called.
    const kinds: [string, LendingKind, string][] = [
      ['aave_supply', 'supply', 'supplied'],
      ['aave_withdraw', 'withdraw', 'withdrew'],
      ['aave_borrow', 'borrow', 'borrowed'],
      ['aave_repay', 'repay', 'repaid'],
    ];
    for (const [tool, kind, done] of kinds)
      this.approvals.registerExternal(
        tool,
        async (row) => {
          if (
            !(await this.grants.allows(row.requestedForId, row.agentId, tool))
          )
            throw new Error(
              `The agent no longer has access to that on Aave, so nothing was done. Calling it again asks the user for access.`,
            );
          const { lending } = row.input as unknown as LendingApproval;
          return {
            [done]: await this.aave.execute(
              row.requestedForId,
              row.agentId,
              kind,
              lending,
            ),
          };
        },
        { atMostOnce: true },
      );
  }
}
