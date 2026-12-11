import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { AltanaModule } from '../altana/altana.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { RelayBridgeActions } from './relay.actions.js';
import { RelayApi } from './relay.api.js';
import { RelayBridge } from './relay.service.js';
import { RelayBridgeTools } from './relay.tools.js';
import { RelaySwapActions } from './relay-swap.actions.js';
import { RelaySwap } from './relay-swap.service.js';
import { RelaySwapTools } from './relay-swap.tools.js';
import { RelayWallets } from './relay-wallet.js';

/** Relay for agents: bridges and swaps from the user's Altana and Privy wallets (relay.integration.ts). */
@Module({
  imports: [
    IntegrationsModule,
    ToolsModule,
    AltanaModule,
    WalletModule,
    DappWalletsModule,
  ],
  providers: [
    RelayApi,
    RelayBridge,
    RelayWallets,
    RelayBridgeTools,
    RelayBridgeActions,
    RelaySwap,
    RelaySwapTools,
    RelaySwapActions,
  ],
})
export class RelayModule {}
