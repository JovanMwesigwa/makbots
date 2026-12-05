import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { AltanaModule } from '../altana/altana.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { UniswapActions } from './uniswap.actions.js';
import { UniswapService } from './uniswap.service.js';
import { UniswapTools } from './uniswap.tools.js';

/** Uniswap swaps for agents, on the user's Altana wallet (uniswap.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, AltanaModule],
  providers: [UniswapService, UniswapTools, UniswapActions],
})
export class UniswapModule {}
