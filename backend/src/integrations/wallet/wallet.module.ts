import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletActions } from './wallet.actions.js';
import { EvmChains } from './evm-chains.js';
import { Wallets } from './wallet.client.js';
import { WalletController } from './wallet.controller.js';
import { WalletTools } from './wallet.tools.js';

/**
 * The user's wallet for agents, in their own Privy app: connecting it (their keys),
 * the agent functions, and payments once approved. Which agents may use it
 * is the user's grant (wallet.integration.ts).
 */
@Module({
  imports: [IntegrationsModule, ToolsModule],
  controllers: [WalletController],
  providers: [Wallets, EvmChains, WalletTools, WalletActions],
  exports: [Wallets, EvmChains],
})
export class WalletModule {}
