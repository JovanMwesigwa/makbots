import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { Jupiter, type JupiterSwapApproval } from './jupiter.service.js';

/**
 * A Jupiter swap the user approved: made from their Solana wallet at
 * Jupiter's price then, never for less than the least approved. The agent
 * must still have access. Runs at most once.
 */
@Injectable()
export class JupiterActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly jupiter: Jupiter,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'jupiter_swap',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'jupiter_swap',
          ))
        )
          throw new Error(
            'The agent no longer has access to swap on Jupiter, so nothing was swapped. Calling it again asks the user for access.',
          );
        const { trade, minOut } = row.input as unknown as JupiterSwapApproval;
        return {
          swapped: await this.jupiter.swap(
            row.requestedForId,
            trade,
            BigInt(minOut),
          ),
        };
      },
      { atMostOnce: true },
    );
  }
}
