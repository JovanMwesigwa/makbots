import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { GmailActions } from './gmail.actions.js';
import { Gmail } from './gmail.client.js';
import { GmailTools } from './gmail.tools.js';

/**
 * Gmail for agents: the API client, the agent function (`@AgentFunction()`,
 * which `@nestjs/ai` finds here), and sending once approved. Which agents
 * may send is the user's grant (gmail.integration.ts lists the permission).
 */
@Module({
  imports: [IntegrationsModule, ToolsModule],
  providers: [Gmail, GmailTools, GmailActions],
  exports: [Gmail],
})
export class GmailModule {}
