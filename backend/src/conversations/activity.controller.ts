import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { AgentActivityService } from './agent-activity.js';

/**
 * What each of the organisation's agents is up to for the signed-in user
 * (working, needs you, done, ready), for the sidebar; live over Inngest
 * Realtime with the token.
 */
@Controller('organisations/:organisationId/activity')
@Can.Anyone()
export class ActivityController {
  constructor(private readonly activity: AgentActivityService) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.activity.list(user, organisationId);
  }

  /** A token for the browser to watch the user's own activity channel. */
  @Get('realtime-token')
  token(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.activity.token(user, organisationId);
  }
}
