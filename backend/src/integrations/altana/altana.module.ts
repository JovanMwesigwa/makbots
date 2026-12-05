import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { AltanaActions } from './altana.actions.js';
import { AltanaChain } from './altana.chain.js';
import { AltanaController } from './altana.controller.js';
import { AltanaWallets } from './altana.service.js';
import { AltanaTools } from './altana.tools.js';

/**
 * The user's Altana wallet for agents (Celo, BNB Chain, Base): the wallet their passkey
 * made, the wallet's key, and the agent functions. Which agents may use
 * it is the user's grant (altana.integration.ts); sending also needs the
 * session the user granted with their passkey.
 */
@Module({
  imports: [IntegrationsModule, ToolsModule],
  controllers: [AltanaController],
  providers: [AltanaChain, AltanaWallets, AltanaTools, AltanaActions],
  // Apps that run on the wallet (Uniswap, Aave) use its key and its chains.
  exports: [AltanaChain, AltanaWallets],
})
export class AltanaModule {}
