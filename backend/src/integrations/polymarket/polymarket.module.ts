import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { PolymarketClob } from './polymarket-clob.js';
import { PolymarketTrading } from './polymarket-trading.js';
import { PolymarketApi } from './polymarket.api.js';
import { PolymarketController } from './polymarket.controller.js';
import { PolymarketVenue } from './polymarket.venue.js';

/** Polymarket as a prediction venue (polymarket.integration.ts): its markets, and live bets from the user's own account. */
@Module({
  imports: [IntegrationsModule, WalletModule, DappWalletsModule],
  controllers: [PolymarketController],
  providers: [
    PolymarketApi,
    PolymarketClob,
    PolymarketTrading,
    PolymarketVenue,
  ],
  exports: [PolymarketVenue],
})
export class PolymarketModule {}
