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
import { StartGitHubDto } from './dto/start-github.dto.js';

/** The web app, where GitHub's redirects send the user back to. */
const appUrl = () => process.env.APP_URL ?? 'http://localhost:3001';

/**
 * Connecting GitHub through the makbots GitHub App. `start` gives GitHub's
 * sign-in page; GitHub calls `callback`, which stores the account and, if
 * the app isn't on any of their repositories yet, sends them on to choose
 * some. Once they've chosen, GitHub calls `installed` (the app's Setup URL),
 * which sends them back to the app.
 */
@Controller('integrations/github')
export class GitHubController {
  private readonly logger = new Logger(GitHubController.name);

  constructor(private readonly connections: ConnectionsService) {}

  @Post('start')
  @Can.Anyone()
  @HttpCode(200)
  start(@CurrentUser() user: PublicUser, @Body() body: StartGitHubDto) {
    return this.connections.startGitHub(user.id, body.returnTo);
  }

  /** GitHub's page to choose repositories, coming back to `returnTo`. */
  @Post('repositories')
  @Can.Anyone()
  @HttpCode(200)
  repositories(@CurrentUser() user: PublicUser, @Body() body: StartGitHubDto) {
    return this.connections.chooseGitHubRepos(user.id, body.returnTo);
  }

  /** GitHub's redirect: no bearer token here; the signed `state` says whose account it is. */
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
          ? 'You cancelled connecting GitHub.'
          : "GitHub didn't finish connecting. Try again.",
      );
      return { url: back.toString() };
    }
    try {
      const { integration, installUrl } = await this.connections.finishGitHub(
        code,
        state,
      );
      if (installUrl) return { url: installUrl };
      back.searchParams.set('connected', integration);
    } catch (failure) {
      this.logger.warn(`Connecting GitHub failed: ${String(failure)}`);
      back.searchParams.set(
        'connect_error',
        failure instanceof HttpException && failure.getStatus() < 500
          ? failure.message
          : "Couldn't connect GitHub. Try again.",
      );
    }
    return { url: back.toString() };
  }

  /**
   * The app's Setup URL: GitHub sends the user here after they install the
   * app or change its repositories. Back to where they started, if known.
   */
  @Get('installed')
  @Public()
  @Redirect()
  installed(@Query('state') state?: string) {
    const back = new URL(
      this.connections.returnToOf(state) ?? '/apps',
      appUrl(),
    );
    back.searchParams.set('connected', 'github');
    return { url: back.toString() };
  }
}
