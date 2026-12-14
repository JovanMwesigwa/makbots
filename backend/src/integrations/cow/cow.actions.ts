import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import {
  TradeProviders,
  type TradeOrderState,
} from '../../trading/trade-providers.js';
import { GrantsService } from '../grants/grants.service.js';
import { CowApi } from './cow.api.js';
import { Cow, type CowOrderApproval } from './cow.service.js';

/**
 * A CoW Protocol order the user approved: placed from the Privy wallet as
 * approved (the amount, the least to get, how long it's open), then tracked
 * until it closes, so the agent can say when it fills. The agent must
 * still have access. Runs at most once. Also CoW as an exchange orders are
 * tracked on: its orders' state, and cancelling one from the app.
 */
@Injectable()
export class CowActions implements OnModuleInit {
  private readonly logger = new Logger(CowActions.name);

  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly cow: Cow,
    private readonly api: CowApi,
    private readonly orders: TradeOrdersService,
    private readonly providers: TradeProviders,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'cow_place_order',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'cow_place_order',
          ))
        )
          throw new Error(
            'The agent no longer has access to place CoW Protocol orders, so nothing was placed. Calling it again asks the user for access.',
          );
        const { placed, track } = await this.cow.place(
          row.requestedForId,
          row.agentId,
          row.input as unknown as CowOrderApproval,
        );
        // Placed: tracking it mustn't turn that into a failure.
        const tracked = await this.orders
          .record({
            ...track,
            provider: 'cow',
            organisationId: row.organisationId,
            userId: row.requestedForId,
            agentId: row.agentId,
            conversationId: row.conversationId,
          })
          .then(
            () => true,
            (error: unknown) => {
              this.logger.error(
                `Placed CoW order ${placed.orderId} but couldn't track it: ${String(error)}`,
              );
              return false;
            },
          );
        return {
          placed,
          ...(tracked && {
            tracking: "You'll post in this chat when it fills or expires.",
          }),
        };
      },
      { atMostOnce: true },
    );

    this.providers.register('cow', {
      name: 'CoW Protocol',
      state: async (order): Promise<TradeOrderState> => {
        const o = await this.api.order(order.chain, order.externalId);
        switch (o.status) {
          case 'fulfilled':
            return {
              status: 'filled',
              sold: o.executedSellAmount,
              bought: o.executedBuyAmount,
            };
          case 'cancelled':
          case 'expired':
            return { status: o.status };
          default:
            return { status: 'open' };
        }
      },
      cancel: async (order) => {
        await this.cow.cancel(order.userId, order.chain, order.externalId);
      },
    });
  }
}
