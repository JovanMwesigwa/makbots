import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { AaveActions } from './aave.actions.js';
import { AaveChain } from './aave.chain.js';
import { AaveService } from './aave.service.js';
import { AaveTools } from './aave.tools.js';

/** Aave lending for agents, from any of the user's wallets (aave.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, DappWalletsModule],
  providers: [AaveChain, AaveService, AaveTools, AaveActions],
})
export class AaveModule {}
