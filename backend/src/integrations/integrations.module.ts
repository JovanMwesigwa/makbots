import { SpendingService } from './spending/spending.service.js';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ToolPermissions } from '../tools/tool-permissions.js';
import { ToolsModule } from '../tools/tools.module.js';
import { AccessTools } from './grants/access.tools.js';
import { SetupChecks } from './grants/setup-checks.js';
import { IntegrationTools } from './integration-tools.js';
import { ConnectionsService } from './connections/connections.service.js';
import { GrantsService } from './grants/grants.service.js';
import { GoogleController } from './google/google.controller.js';
import { GoogleOAuth } from './google/google-oauth.js';
import { GitHubController } from './github/github.controller.js';
import { GitHubOAuth } from './github/github-oauth.js';
import { LinearOAuth } from './linear/linear-oauth.js';
import { LinearController } from './connections/oauth-apps.controller.js';
import { IntegrationsController } from './integrations.controller.js';
import { BestSwapTools } from './swaps/best-swap.tools.js';
import { SwapSources } from './swaps/swap-sources.js';

/**
 * What every integration shares: users' connected accounts (connections/),
 * which agents may use them (grants/), and connecting each provider
 * (google/, github/, connections/oauth-apps.controller.ts), and agents asking for access (grants/access.tools.ts). Each integration has its own folder and module beside this one
 * (google-calendar/), with its API client and its agent functions.
 */
@Module({
  imports: [ToolsModule],
  controllers: [
    IntegrationsController,
    GoogleController,
    GitHubController,
    LinearController,
  ],
  providers: [
    ConnectionsService,
    GrantsService,
    GoogleOAuth,
    GitHubOAuth,
    LinearOAuth,
    AccessTools,
    SetupChecks,
    IntegrationTools,
    SpendingService,
    // Every swap app, compared by find_best_swap.
    SwapSources,
    BestSwapTools,
    // The layer every agent function call goes through first (tools/tool-permissions.ts).
    { provide: APP_INTERCEPTOR, useClass: ToolPermissions },
  ],
  exports: [
    ConnectionsService,
    GrantsService,
    AccessTools,
    SetupChecks,
    IntegrationTools,
    SpendingService,
    SwapSources,
  ],
})
export class IntegrationsModule {}
