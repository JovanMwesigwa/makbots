import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { CreateTeamChatDto, UpdateTeamChatDto } from './dto/team-chat.dto.js';
import { TeamChatService } from './team-chat.service.js';

/**
 * The user's group chats in an organisation. Their messages go through the
 * conversation endpoints, under each one's lead's id (`leadId`).
 */
@Controller('organisations/:organisationId/team-chats')
@Can.Anyone()
export class TeamChatController {
  constructor(private readonly teamChat: TeamChatService) {}

  /** Oldest first; the first one is made the first time (every agent in it). Empty when there are no agents. */
  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.teamChat.list(user, organisationId);
  }

  @Post()
  create(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: CreateTeamChatDto,
  ) {
    return this.teamChat.create(user, organisationId, body);
  }

  @Get(':teamChatId')
  get(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('teamChatId', ParseUUIDPipe) teamChatId: string,
  ) {
    return this.teamChat.get(user, organisationId, teamChatId);
  }

  @Patch(':teamChatId')
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('teamChatId', ParseUUIDPipe) teamChatId: string,
    @Body() body: UpdateTeamChatDto,
  ) {
    return this.teamChat.update(user, organisationId, teamChatId, body);
  }

  /** Deletes it and everything said in it, its trading sessions included. Not while one runs, or while the team is replying. */
  @Delete(':teamChatId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('teamChatId', ParseUUIDPipe) teamChatId: string,
  ) {
    await this.teamChat.remove(user, organisationId, teamChatId);
  }
}
