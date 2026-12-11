import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { UniswapActions } from './uniswap.actions.js';
import { UniswapChain } from './uniswap.chain.js';
import { UniswapService } from './uniswap.service.js';
import { UniswapTools } from './uniswap.tools.js';

/** Uniswap swaps for agents, from any of the user's wallets (uniswap.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, DappWalletsModule],
  providers: [UniswapChain, UniswapService, UniswapTools, UniswapActions],
})
export class UniswapModule {}
