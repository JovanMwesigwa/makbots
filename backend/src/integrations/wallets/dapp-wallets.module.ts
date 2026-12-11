import { Module } from '@nestjs/common';
import { AltanaModule } from '../altana/altana.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWallets } from './dapp-wallets.js';

/** The user's wallets (Altana, Privy) for every dapp: picked by network, interchangeable. */
@Module({
  imports: [IntegrationsModule, AltanaModule, WalletModule],
  providers: [DappWallets],
  exports: [DappWallets],
})
export class DappWalletsModule {}
