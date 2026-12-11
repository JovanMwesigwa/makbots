import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { TextileActions } from './textile.actions.js';
import { TextileApi } from './textile.api.js';
import { TextileService } from './textile.service.js';
import { TextileTools } from './textile.tools.js';

/** Textile FX swaps for agents, from any of the user's wallets (textile.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, DappWalletsModule],
  providers: [TextileApi, TextileService, TextileTools, TextileActions],
})
export class TextileModule {}
