import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { ProviderModels } from './provider-models.service.js';

/** Membership is checked in ProviderModels (OrganisationPolicy.view). */
@Controller('organisations/:organisationId/settings/models')
@Can.Anyone()
export class ProviderModelsController {
  constructor(private readonly providerModels: ProviderModels) {}

  /** The models each connected provider offers this organisation's key. */
  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.providerModels.list(user, organisationId);
  }
}
