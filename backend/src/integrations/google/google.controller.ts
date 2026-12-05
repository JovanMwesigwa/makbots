import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ConnectionsService } from '../connections/connections.service.js';
import { StartGoogleDto } from './dto/start-google.dto.js';

/** The web app, where the callback sends the user back to (the Apps page, or where they started). */
const appUrl = () => process.env.APP_URL ?? 'http://localhost:3001';

/**
 * Connecting a Google account: one serves every Google integration
 * (Calendar, Gmail), each asking for its own scopes when it's connected.
 * `start` gives the consent screen's URL; Google calls `callback`, which
 * stores the account and sends the user back to the app's page.
 */
@Controller('integrations/google')
export class GoogleController {
  private readonly logger = new Logger(GoogleController.name);

  constructor(private readonly connections: ConnectionsService) {}

  @Post('start')
  @Can.Anyone()
  @HttpCode(200)
  start(@CurrentUser() user: PublicUser, @Body() body: StartGoogleDto) {
    return this.connections.startGoogle(
      user.id,
      body.integration ?? 'google_calendar',
      body.returnTo,
    );
  }

  /** Google's redirect: no bearer token here; the signed `state` says whose account it is. */
  @Get('callback')
  @Public()
  @Redirect()
  async callback(
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ) {
    const back = new URL(
      this.connections.returnToOf(state) ?? '/apps',
      appUrl(),
    );
    if (error || !code || !state) {
      back.searchParams.set(
        'connect_error',
        error === 'access_denied'
          ? 'You cancelled connecting Google.'
          : "Google didn't finish connecting. Try again.",
      );
      return { url: back.toString() };
    }
    try {
      const { integration } = await this.connections.finishGoogle(code, state);
      back.searchParams.set('connected', integration);
    } catch (failure) {
      this.logger.warn(`Connecting Google failed: ${String(failure)}`);
      back.searchParams.set(
        'connect_error',
        failure instanceof HttpException && failure.getStatus() < 500
          ? failure.message
          : "Couldn't connect Google. Try again.",
      );
    }
    return { url: back.toString() };
  }
}
