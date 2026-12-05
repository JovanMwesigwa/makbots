import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { UniswapService, type SwapApproval } from './uniswap.service.js';

/**
 * What a swap does once the user approves it, for the person who was asked
 * (requestedFor), registered with ApprovalsService: made with the agent's
 * key, at the price then, never for less than the least approved. The agent
 * must still have access. A transaction can't be made safe to repeat, so it
 * runs at most once, and never without asking (no "Always allow").
 */
@Injectable()
export class UniswapActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly uniswap: UniswapService,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'uniswap_swap',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'uniswap_swap',
          ))
        )
          throw new Error(
            'The agent no longer has access to swap, so nothing was swapped. Calling it again asks the user for access.',
          );
        const { trade, minOut } = row.input as unknown as SwapApproval;
        return {
          swapped: await this.uniswap.swap(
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
