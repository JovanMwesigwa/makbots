import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import {
  ConnectionsService,
  PROVIDERS,
  type Provider,
} from './connections/connections.service.js';
import { SetGrantDto } from './grants/dto/set-grant.dto.js';
import { GrantsService } from './grants/grants.service.js';
import { chainNamed } from './altana/altana-network.js';
import { isDapp } from './integration.js';
import { INTEGRATIONS, INTEGRATION_KEYS } from './registry.js';

/**
 * The signed-in user's connected accounts (Google), and which of their
 * agents may use them, how much. Everything here is about the caller's own
 * accounts: nobody grants access to someone else's. Connecting is per
 * provider (google/google.controller.ts).
 */
@Controller('integrations')
@Can.Anyone()
export class IntegrationsController {
  constructor(
    private readonly connections: ConnectionsService,
    private readonly grants: GrantsService,
  ) {}

  @Get()
  list(@CurrentUser() user: PublicUser) {
    return this.connections.list(user.id);
  }

  /**
   * Every app: its kind, and for a dapp the networks it runs on (its
   * deployments), as the Apps page shows them.
   */
  @Get('apps')
  apps() {
    return INTEGRATIONS.map((i) => ({
      key: i.key,
      name: i.name,
      category: i.category,
      ...(isDapp(i) && {
        chains: i.chains.flatMap((key) => {
          const chain = chainNamed(key);
          return chain
            ? [
                {
                  key,
                  name: chain.name,
                  family: chain.family,
                  mainnet: chain.mainnet,
                },
              ]
            : [];
        }),
      }),
    }));
  }

  /** Every grant on the user's connections: agent, integration, permissions. */
  @Get('grants')
  listGrants(@CurrentUser() user: PublicUser) {
    return this.grants.list(user.id);
  }

  /** What an agent may do with the user's account for one integration; no permissions removes its access. */
  @Put(':integration/grants/:agentId')
  setGrant(
    @CurrentUser() user: PublicUser,
    @Param('integration', new ParseEnumPipe(INTEGRATION_KEYS))
    integration: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: SetGrantDto,
  ) {
    return this.grants.set(user.id, integration, agentId, body.permissions);
  }

  /** Removes the account here (its grants go with it) and revokes it at the provider. */
  @Delete(':provider')
  @HttpCode(204)
  async disconnect(
    @CurrentUser() user: PublicUser,
    @Param('provider', new ParseEnumPipe(PROVIDERS)) provider: Provider,
  ) {
    await this.connections.disconnect(user.id, provider);
  }
}
