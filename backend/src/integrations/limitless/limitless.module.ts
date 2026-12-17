import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { LimitlessPartner } from './limitless-partner.js';
import { LimitlessTrading } from './limitless-trading.js';
import { LimitlessApi } from './limitless.api.js';
import { LimitlessController } from './limitless.controller.js';
import { LimitlessVenue } from './limitless.venue.js';

/**
 * Limitless as a prediction venue (limitless.integration.ts): its markets,
 * paper bets, and live bets from each user's own Limitless account, which
 * makbots makes as a Limitless partner (LimitlessTrading).
 */
@Module({
  imports: [IntegrationsModule, WalletModule, DappWalletsModule],
  controllers: [LimitlessController],
  providers: [LimitlessApi, LimitlessPartner, LimitlessTrading, LimitlessVenue],
  exports: [LimitlessVenue],
})
export class LimitlessModule {}
