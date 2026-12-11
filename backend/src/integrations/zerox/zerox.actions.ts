import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { ZeroX, type ZeroXSwapApproval } from './zerox.service.js';

/**
 * A 0x swap the user approved: made from the wallet it was priced for, at
 * 0x's price then, never for less than the least approved. The agent must
 * still have access. Runs at most once, and never without asking.
 */
@Injectable()
export class ZeroXActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly zerox: ZeroX,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'zerox_swap',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'zerox_swap',
          ))
        )
          throw new Error(
            'The agent no longer has access to swap on 0x, so nothing was swapped. Calling it again asks the user for access.',
          );
        const { trade, minOut } = row.input as unknown as ZeroXSwapApproval;
        return {
          swapped: await this.zerox.swap(
            row.requestedForId,
            row.agentId,
            trade,
            BigInt(minOut),
          ),
        };
      },
      { atMostOnce: true },
    );
  }
}
