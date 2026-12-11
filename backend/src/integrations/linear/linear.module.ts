import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { Linear } from './linear.client.js';
import { LinearTools } from './linear.tools.js';

/**
 * Linear for agents: the GraphQL client and the agent functions
 * (`@AgentFunction()`, which `@nestjs/ai` finds here). Seeing and changing
 * are granted separately (linear.integration.ts).
 */
@Module({
  imports: [IntegrationsModule, ToolsModule],
  providers: [Linear, LinearTools],
  exports: [Linear],
})
export class LinearModule {}
