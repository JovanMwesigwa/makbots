import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { ConnectTelegramDto, SetTelegramAgentDto } from './dto/telegram.dto.js';
import type { TelegramUpdate } from './telegram.api.js';
import { TelegramService } from './telegram.service.js';

/** The user's Telegram bot in an organisation: set up, switch the agent, disconnect. */
@Controller('organisations/:organisationId/telegram')
@Can.Anyone()
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  /** null when it isn't connected. */
  @Get()
  status(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.telegram.status(user, organisationId);
  }

  @Put()
  connect(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: ConnectTelegramDto,
  ) {
    return this.telegram.connect(user, organisationId, body);
  }

  @Patch()
  setAgent(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: SetTelegramAgentDto,
  ) {
    return this.telegram.setAgent(user, organisationId, body.agentId);
  }

  @Delete()
  @HttpCode(204)
  async disconnect(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    await this.telegram.disconnect(user, organisationId);
  }
}

/**
 * Where Telegram sends a bot's messages, when the API is public
 * (TELEGRAM_WEBHOOK_URL). Its secret header says the call is Telegram's.
 */
@Controller('telegram/webhook')
export class TelegramWebhookController {
  constructor(private readonly telegram: TelegramService) {}

  @Post(':id')
  @Public()
  @HttpCode(200)
  async receive(
    @Param('id') id: string,
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: TelegramUpdate,
  ) {
    await this.telegram.webhook(id, secret, update);
    return { ok: true };
  }
}
