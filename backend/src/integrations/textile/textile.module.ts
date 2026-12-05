import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { AltanaModule } from '../altana/altana.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { TextileActions } from './textile.actions.js';
import { TextileApi } from './textile.api.js';
import { TextileService } from './textile.service.js';
import { TextileTools } from './textile.tools.js';

/** Textile FX swaps for agents, on the user's Altana wallet (textile.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, AltanaModule],
  providers: [TextileApi, TextileService, TextileTools, TextileActions],
})
export class TextileModule {}
