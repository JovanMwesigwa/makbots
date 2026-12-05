import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { GoogleCalendarActions } from './google-calendar.actions.js';
import { GoogleCalendar } from './google-calendar.client.js';
import { GoogleCalendarTools } from './google-calendar.tools.js';

/**
 * Google Calendar for agents: the API client, the agent functions
 * (`@AgentFunction()`, which `@nestjs/ai` finds here), and the changes that
 * run once approved. Which agents get which functions is the
 * user's grant (google-calendar.integration.ts lists the permissions).
 */
@Module({
  imports: [IntegrationsModule, ToolsModule],
  providers: [GoogleCalendar, GoogleCalendarTools, GoogleCalendarActions],
  exports: [GoogleCalendar],
})
export class GoogleCalendarModule {}
