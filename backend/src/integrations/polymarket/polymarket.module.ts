import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { TradingModule } from '../../trading/trading.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { PolymarketApi } from './polymarket.api.js';
import { PolymarketController } from './polymarket.controller.js';
import {
  Polymarket,
  PolymarketSettleFunction,
  PolymarketSettleQueue,
} from './polymarket.service.js';
import { PolymarketTools } from './polymarket.tools.js';

/** Polymarket, read-only and on paper (polymarket.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, TradingModule],
  controllers: [PolymarketController],
  providers: [
    PolymarketApi,
    PolymarketSettleQueue,
    Polymarket,
    PolymarketTools,
    PolymarketSettleFunction,
  ],
  exports: [PolymarketSettleFunction],
})
export class PolymarketModule {}
