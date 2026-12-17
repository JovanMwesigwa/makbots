import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { TradingModule } from '../../trading/trading.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { PolymarketApi } from './polymarket.api.js';
import { PolymarketController } from './polymarket.controller.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { PolymarketActions } from './polymarket.actions.js';
import { PolymarketCardBets } from './polymarket-card-bets.js';
import { PolymarketClob } from './polymarket-clob.js';
import { PolymarketLive } from './polymarket-live.js';
import {
  PolymarketSettleFunction,
  PolymarketSettler,
} from './polymarket-settle.js';
import { Polymarket, PolymarketSettleQueue } from './polymarket.service.js';
import { PolymarketTools } from './polymarket.tools.js';

/** Polymarket: read-only, paper bets, and live bets from the user's own account (polymarket.integration.ts). */
@Module({
  imports: [
    IntegrationsModule,
    ToolsModule,
    TradingModule,
    WalletModule,
    DappWalletsModule,
  ],
  controllers: [PolymarketController],
  providers: [
    PolymarketApi,
    PolymarketClob,
    PolymarketSettleQueue,
    Polymarket,
    PolymarketLive,
    PolymarketCardBets,
    PolymarketTools,
    PolymarketActions,
    PolymarketSettler,
    PolymarketSettleFunction,
  ],
  exports: [PolymarketSettleFunction],
})
export class PolymarketModule {}
