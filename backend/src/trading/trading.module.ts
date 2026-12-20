import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { TradeOrderTimers } from './trade-order-timers.js';
import { TradeOrderQueue } from './trade-order-queue.js';
import { TradeOrdersService } from './trade-orders.service.js';
import { TradeProviders } from './trade-providers.js';
import { TradingController } from './trading.controller.js';

/**
 * Orders that fill later, across exchanges: tracked until they close
 * (TradeOrderTimers, served by main.ts), listed and cancelled from
 * the app. Exchanges register in TradeProviders and record their orders
 * with TradeOrdersService (CoW Protocol: CowActions).
 */
@Module({
  imports: [ConversationsModule],
  controllers: [TradingController],
  providers: [
    TradeProviders,
    TradeOrderQueue,
    TradeOrdersService,
    TradeOrderTimers,
  ],
  exports: [TradeProviders, TradeOrdersService, TradeOrderTimers],
})
export class TradingModule {}
