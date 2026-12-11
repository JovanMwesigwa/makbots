import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { JupiterActions } from './jupiter.actions.js';
import { JupiterApi } from './jupiter.api.js';
import { Jupiter } from './jupiter.service.js';
import { JupiterTools } from './jupiter.tools.js';

/** Jupiter swaps on Solana, from the user's Privy wallet (jupiter.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, WalletModule],
  providers: [JupiterApi, Jupiter, JupiterTools, JupiterActions],
})
export class JupiterModule {}
