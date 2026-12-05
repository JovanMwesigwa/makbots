import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { TextileService, type FxApproval } from './textile.service.js';

/**
 * What a Textile swap does once the user approves it, for the person who
 * was asked (requestedFor): a firm quote then, never for less than the
 * least approved, made with the wallet's key. The agent must still have
 * access. A transaction can't be made safe to repeat, so it runs at most
 * once, and never without asking (no "Always allow").
 */
@Injectable()
export class TextileActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly textile: TextileService,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'textile_swap',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'textile_swap',
          ))
        )
          throw new Error(
            'The agent no longer has access to swap, so nothing was swapped. Calling it again asks the user for access.',
          );
        const { trade, minOut } = row.input as unknown as FxApproval;
        return {
          swapped: await this.textile.swap(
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
