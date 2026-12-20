import { Injectable } from '@nestjs/common';
import { TimersService } from '../timers/timers.service.js';
import { TRADE_ORDER_CHECK } from './trade-order-queue.js';
import { TradeOrdersService } from './trade-orders.service.js';

/**
 * Open orders' checks, on the heartbeat (TimersService): each asks the
 * exchange and says when the next is due while the order is still open.
 * Once the order closes, the agent says so in its chat
 * (TradeOrdersService.check).
 */
@Injectable()
export class TradeOrderTimers {
  constructor(timers: TimersService, orders: TradeOrdersService) {
    timers.register(TRADE_ORDER_CHECK, (orderId) => orders.check(orderId));
  }
}
