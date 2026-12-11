import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { PrivyBridgeActions } from './privy-bridge.actions.js';
import { PrivyBridge } from './privy-bridge.service.js';
import { PrivyBridgeTools } from './privy-bridge.tools.js';

/** Privy Bridge: cross-chain moves on the user's Privy wallet (privy-bridge.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, WalletModule],
  providers: [PrivyBridge, PrivyBridgeTools, PrivyBridgeActions],
})
export class PrivyBridgeModule {}
