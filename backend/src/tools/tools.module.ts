import { Module } from '@nestjs/common';
import { ApprovalsService } from './approvals.service.js';
import { TOOL_PROVIDERS } from './tool-catalog.js';

/**
 * What agents can do: the built-in agent functions (`@AgentFunction()`,
 * found by `@nestjs/ai` wherever they're provided; integrations provide
 * theirs in their own modules) and the approvals that gate actions with
 * consequences.
 */
@Module({
  providers: [ApprovalsService, ...TOOL_PROVIDERS],
  exports: [ApprovalsService],
})
export class ToolsModule {}
