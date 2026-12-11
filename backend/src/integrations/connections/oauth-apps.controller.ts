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
import { ConnectionsService } from './connections.service.js';
import { StartConnectDto } from './dto/start-connect.dto.js';

/** The web app, where the providers' redirects send the user back to. */
const appUrl = () => process.env.APP_URL ?? 'http://localhost:3001';

type Provider = 'linear';
const NAMES: Record<Provider, string> = { linear: 'Linear' };

/**
 * Back from a provider's sign-in page: the account is stored for the user
 * who started (the signed `state`), and the browser goes back to the app
 * with `connected` or `connect_error`.
 */
async function finish(
  connections: ConnectionsService,
  logger: Logger,
  provider: Provider,
  q: { code?: string; state?: string; error?: string },
) {
  const back = new URL(connections.returnToOf(q.state) ?? '/apps', appUrl());
  const name = NAMES[provider];
  if (q.error || !q.code || !q.state) {
    back.searchParams.set(
      'connect_error',
      q.error === 'access_denied'
        ? `You cancelled connecting ${name}.`
        : `${name} didn't finish connecting. Try again.`,
    );
    return { url: back.toString() };
  }
  try {
    const integration = await connections.finishLinear(q.code, q.state);
    back.searchParams.set('connected', integration);
  } catch (failure) {
    logger.warn(`Connecting ${name} failed: ${String(failure)}`);
    back.searchParams.set(
      'connect_error',
      failure instanceof HttpException && failure.getStatus() < 500
        ? failure.message
        : `Couldn't connect ${name}. Try again.`,
    );
  }
  return { url: back.toString() };
}

/** Connecting Linear through the makbots Linear app. */
@Controller('integrations/linear')
export class LinearController {
  private readonly logger = new Logger(LinearController.name);

  constructor(private readonly connections: ConnectionsService) {}

  @Post('start')
  @Can.Anyone()
  @HttpCode(200)
  start(@CurrentUser() user: PublicUser, @Body() body: StartConnectDto) {
    return this.connections.startLinear(user.id, body.returnTo);
  }

  /** Linear's redirect: no bearer token here; the signed `state` says whose account it is. */
  @Get('callback')
  @Public()
  @Redirect()
  callback(
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ) {
    return finish(this.connections, this.logger, 'linear', {
      code,
      state,
      error,
    });
  }
}
