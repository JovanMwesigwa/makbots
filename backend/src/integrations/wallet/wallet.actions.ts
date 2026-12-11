import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { Wallets, type Payment } from './wallet.client.js';

/**
 * What a payment does once the user approves it: sent from the wallet of
 * the person who was asked (requestedFor). The agent must still be allowed
 * to send. Money can't be sent back, so it runs at most once, and it's never
 * "routine": "Always allow" doesn't cover it.
 */
@Injectable()
export class WalletActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly wallets: Wallets,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'wallet_send',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'wallet_send',
          ))
        )
          throw new Error(
            'The agent may no longer send from this wallet, so nothing was sent. Calling it again asks the user for access.',
          );
        // The card's details aren't part of the payment.
        const { checkout: _checkout, ...payment } =
          row.input as unknown as Payment & { checkout?: unknown };
        const sent = await this.wallets.send(row.requestedForId, payment);
        return { sent };
      },
      { atMostOnce: true },
    );
  }
}
