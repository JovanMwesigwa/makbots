import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { RelaySwap, type RelaySwapApproval } from './relay-swap.service.js';

/**
 * A Relay swap the user approved: made with the wallet's key, at Relay's
 * price then, never for less than the least approved. The agent must
 * still have access. Runs at most once, and never without asking.
 */
@Injectable()
export class RelaySwapActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly relay: RelaySwap,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'relay_swap',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'relay_swap',
          ))
        )
          throw new Error(
            'The agent no longer has access to swap, so nothing was swapped. Calling it again asks the user for access.',
          );
        // The trade says which wallet it's from (Altana's, for older ones).
        const { trade, minOut } = row.input as unknown as RelaySwapApproval;
        return {
          swapped: await this.relay.swap(
            row.requestedForId,
            row.agentId,
            { ...trade, wallet: trade.wallet ?? 'altana' },
            BigInt(minOut),
          ),
        };
      },
      { atMostOnce: true },
    );
  }
}
