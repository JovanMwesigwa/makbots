import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { GitHub } from './github.client.js';
import { GitHubTools } from './github.tools.js';

/**
 * GitHub for agents: the API client and the read-only agent functions
 * (`@AgentFunction()`, which `@nestjs/ai` finds here). Which agents may
 * read is the user's grant (github.integration.ts lists the permissions).
 */
@Module({
  imports: [IntegrationsModule, ToolsModule],
  providers: [GitHub, GitHubTools],
  exports: [GitHub],
})
export class GitHubModule {}
