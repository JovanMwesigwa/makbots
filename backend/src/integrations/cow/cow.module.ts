import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { TradingModule } from '../../trading/trading.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { CowActions } from './cow.actions.js';
import { CowApi } from './cow.api.js';
import { Cow } from './cow.service.js';
import { CowTools } from './cow.tools.js';

/** CoW Protocol orders from the user's Privy wallet (cow.integration.ts). */
@Module({
  imports: [
    IntegrationsModule,
    ToolsModule,
    TradingModule,
    WalletModule,
    DappWalletsModule,
  ],
  providers: [CowApi, Cow, CowTools, CowActions],
})
export class CowModule {}
