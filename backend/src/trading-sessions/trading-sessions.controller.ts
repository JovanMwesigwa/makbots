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
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { StartSessionDto } from './dto/start-session.dto.js';
import { UpdateSessionDto } from './dto/update-session.dto.js';
import { TradingSessionsService } from './trading-sessions.service.js';

/** The user's trading sessions in their group chat: the latest, past ones, start, stop. */
@Controller('organisations/:organisationId/trading-sessions')
@Can.Anyone()
export class TradingSessionsController {
  constructor(private readonly sessions: TradingSessionsService) {}

  /** A group chat's latest session (running or ended), or null. */
  @Get('current')
  current(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Query('teamChatId', ParseUUIDPipe) teamChatId: string,
  ) {
    return this.sessions.current(user, organisationId, teamChatId);
  }

  @Get()
  history(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Query('teamChatId', ParseUUIDPipe) teamChatId: string,
  ) {
    return this.sessions.history(user, organisationId, teamChatId);
  }

  @Post()
  start(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: StartSessionDto,
  ) {
    return this.sessions.start(user, organisationId, body);
  }

  /** Deletes it, and its part of the group chat (stopped first if it's running). */
  @Delete(':sessionId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    await this.sessions.remove(user, organisationId, sessionId);
  }

  /** One of the user's sessions (a past one, opened from the group's list). */
  @Get(':sessionId')
  one(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessions.one(user, organisationId, sessionId);
  }

  /** Changes a running session: limits, risk level, the agents' words, how long it runs. */
  @Patch(':sessionId')
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() body: UpdateSessionDto,
  ) {
    return this.sessions.update(user, organisationId, sessionId, body);
  }

  /** An ended session's receipt, for the slip its owner downloads. */
  @Get(':sessionId/receipt')
  receipt(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessions.receipt(user, organisationId, sessionId);
  }

  @Post(':sessionId/stop')
  @HttpCode(200)
  stop(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessions.stop(user, organisationId, sessionId);
  }

  /** Picks a stopped (or failed) session up again, for the time it had left. */
  @Post(':sessionId/resume')
  @HttpCode(200)
  resume(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessions.resume(user, organisationId, sessionId);
  }

  /** Pauses a running session: no trading, the clock stopped, positions kept. */
  @Post(':sessionId/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessions.pause(user, organisationId, sessionId);
  }

  /** Continues a paused session. */
  @Post(':sessionId/continue')
  @HttpCode(200)
  carryOn(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessions.carryOn(user, organisationId, sessionId);
  }
}
