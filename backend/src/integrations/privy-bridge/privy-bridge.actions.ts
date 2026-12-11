import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { PrivyBridge, type BridgePlan } from './privy-bridge.service.js';

/** A bridge the user approved: made once, as shown on the card. */
@Injectable()
export class PrivyBridgeActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly bridge: PrivyBridge,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'privy_bridge_send',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'privy_bridge_send',
          ))
        )
          throw new Error(
            'The agent may no longer bridge from this wallet, so nothing was sent. Calling it again asks the user for access.',
          );
        // The card's details aren't part of the bridge.
        const { checkout: _checkout, ...plan } =
          row.input as unknown as BridgePlan & { checkout?: unknown };
        return { bridged: await this.bridge.bridge(row.requestedForId, plan) };
      },
      { atMostOnce: true },
    );
  }
}
