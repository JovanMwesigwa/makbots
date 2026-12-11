import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { RelayBridge, type RelayApproval } from './relay.service.js';

/**
 * A bridge the user approved (from the Altana or Privy wallet, as its plan
 * says): made from that wallet, at Relay's price
 * then, never for less than the least approved. The agent must still have
 * access. Runs at most once, and never without asking.
 */
@Injectable()
export class RelayBridgeActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly bridge: RelayBridge,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'relay_bridge_send',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'relay_bridge_send',
          ))
        )
          throw new Error(
            'The agent may no longer bridge from this wallet, so nothing was sent. Calling it again asks the user for access.',
          );
        // The plan says which wallet it leaves from.
        const { plan, minOut } = row.input as unknown as RelayApproval;
        return {
          bridged: await this.bridge.bridge(
            row.requestedForId,
            row.agentId,
            plan,
            BigInt(minOut),
          ),
        };
      },
      { atMostOnce: true },
    );
  }
}
