import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ConnectSlackDto, SetSlackAgentDto } from './dto/slack-chat.dto.js';
import { SlackChatService } from './slack-chat.service.js';

/** The user's own Slack app: connect it by its keys, switch the agent, disconnect. */
@Controller('organisations/:organisationId/slack')
@Can.Anyone()
export class SlackChatController {
  constructor(private readonly slack: SlackChatService) {}

  /** null when it isn't connected. */
  @Get()
  status(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.slack.status(user, organisationId);
  }

  @Put()
  connect(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: ConnectSlackDto,
  ) {
    return this.slack.connect(user, organisationId, body);
  }

  @Patch()
  setAgent(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: SetSlackAgentDto,
  ) {
    return this.slack.setAgent(user, organisationId, body.agentId);
  }

  @Delete()
  @HttpCode(204)
  async disconnect(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    await this.slack.disconnect(user, organisationId);
  }
}
