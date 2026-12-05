import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { AltanaWallets, type Payment } from './altana.service.js';

/**
 * What a payment does once the user approves it, for the person who was
 * asked (requestedFor), registered with ApprovalsService: sent with the
 * wallet's key, after the same checks. The agent must still have access. A
 * transaction can't be made safe to repeat, so it runs at most once, and
 * never without asking (no "Always allow").
 */
@Injectable()
export class AltanaActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly wallets: AltanaWallets,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'altana_send',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'altana_send',
          ))
        )
          throw new Error(
            'The agent no longer has access to send, so nothing was sent. Calling it again asks the user for access.',
          );
        const { payment } = row.input as unknown as { payment: Payment };
        return {
          sent: await this.wallets.send(
            row.requestedForId,
            row.agentId,
            payment,
          ),
        };
      },
      { atMostOnce: true },
    );
  }
}
