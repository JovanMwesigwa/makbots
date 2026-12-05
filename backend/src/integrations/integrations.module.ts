import { SpendingService } from './spending/spending.service.js';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ToolPermissions } from '../tools/tool-permissions.js';
import { ToolsModule } from '../tools/tools.module.js';
import { AccessTools } from './grants/access.tools.js';
import { IntegrationTools } from './integration-tools.js';
import { ConnectionsService } from './connections/connections.service.js';
import { GrantsService } from './grants/grants.service.js';
import { GoogleController } from './google/google.controller.js';
import { GoogleOAuth } from './google/google-oauth.js';
import { GitHubController } from './github/github.controller.js';
import { GitHubOAuth } from './github/github-oauth.js';
import { IntegrationsController } from './integrations.controller.js';

/**
 * What every integration shares: users' connected accounts (connections/),
 * which agents may use them (grants/), and connecting each provider
 * (google/, github/), and agents asking for access (grants/access.tools.ts). Each integration has its own folder and module beside this one
 * (google-calendar/), with its API client and its agent functions.
 */
@Module({
  imports: [ToolsModule],
  controllers: [IntegrationsController, GoogleController, GitHubController],
  providers: [
    ConnectionsService,
    GrantsService,
    GoogleOAuth,
    GitHubOAuth,
    AccessTools,
    IntegrationTools,
    SpendingService,
    // The layer every agent function call goes through first (tools/tool-permissions.ts).
    { provide: APP_INTERCEPTOR, useClass: ToolPermissions },
  ],
  exports: [
    ConnectionsService,
    GrantsService,
    AccessTools,
    IntegrationTools,
    SpendingService,
  ],
})
export class IntegrationsModule {}
