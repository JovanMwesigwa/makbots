import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { UpdateTeamChatDto } from './dto/team-chat.dto.js';
import { TeamChatService } from './team-chat.service.js';

/**
 * The user's team chat in an organisation. Its messages go through the
 * conversation endpoints, under its lead's id (`leadId`).
 */
@Controller('organisations/:organisationId/team-chat')
@Can.Anyone()
export class TeamChatController {
  constructor(private readonly teamChat: TeamChatService) {}

  /** Made the first time (every agent in it); null when there are no agents. */
  @Get()
  get(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.teamChat.get(user, organisationId);
  }

  @Patch()
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: UpdateTeamChatDto,
  ) {
    return this.teamChat.update(user, organisationId, body);
  }
}
