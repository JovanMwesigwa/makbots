import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { AltanaModule } from '../altana/altana.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { AaveActions } from './aave.actions.js';
import { AaveService } from './aave.service.js';
import { AaveTools } from './aave.tools.js';

/** Aave lending for agents, on the user's Altana wallet (aave.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, AltanaModule],
  providers: [AaveService, AaveTools, AaveActions],
})
export class AaveModule {}
