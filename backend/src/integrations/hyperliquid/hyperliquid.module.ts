import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { TradingModule } from '../../trading/trading.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { CircleIris } from './hyperliquid-cctp.js';
import { HyperliquidActions } from './hyperliquid.actions.js';
import { HyperliquidApi } from './hyperliquid.api.js';
import { HyperliquidController } from './hyperliquid.controller.js';
import { Hyperliquid } from './hyperliquid.service.js';
import { HyperliquidTools } from './hyperliquid.tools.js';
import { PerpsRulesService } from './perps-rules.service.js';
import {
  PerpsStrategies,
  PerpsStrategiesFunction,
  PerpsStrategyQueue,
} from './perps-strategies.js';
import {
  PerpsWatchFunction,
  PerpsWatchQueue,
  PerpsWatcher,
} from './perps-watch.js';

/** Hyperliquid perpetuals from the user's Privy wallet's account (hyperliquid.integration.ts). */
@Module({
  imports: [
    IntegrationsModule,
    ToolsModule,
    TradingModule,
    WalletModule,
    DappWalletsModule,
  ],
  controllers: [HyperliquidController],
  providers: [
    HyperliquidApi,
    CircleIris,
    Hyperliquid,
    PerpsRulesService,
    HyperliquidTools,
    HyperliquidActions,
    PerpsWatchQueue,
    PerpsWatcher,
    PerpsWatchFunction,
    PerpsStrategyQueue,
    PerpsStrategies,
    PerpsStrategiesFunction,
  ],
  exports: [
    PerpsWatchFunction,
    PerpsStrategiesFunction,
    Hyperliquid,
    PerpsWatcher,
  ],
})
export class HyperliquidModule {}
