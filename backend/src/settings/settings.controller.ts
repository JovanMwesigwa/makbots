import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { AiProvider } from '../generated/prisma/enums.js';
import type { PublicUser } from '../users/users.service.js';
import { SetProviderKeyDto } from './dto/set-provider-key.dto.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { SettingsService } from './settings.service.js';

/** Role checks live in SettingsService (OrganisationPolicy): members read, ADMINs write. */
@Controller('organisations/:organisationId/settings')
@Can.Anyone()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.settings.get(user, organisationId);
  }

  /** Default AI provider and model for agents without their own. */
  @Patch()
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: UpdateSettingsDto,
  ) {
    return this.settings.update(user, organisationId, body);
  }

  /** Adds or replaces the API key for a provider (ANTHROPIC, OPENAI, GOOGLE). */
  @Put('providers/:provider/key')
  setProviderKey(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('provider', new ParseEnumPipe(AiProvider)) provider: AiProvider,
    @Body() body: SetProviderKeyDto,
  ) {
    return this.settings.setProviderKey(
      user,
      organisationId,
      provider,
      body.apiKey,
    );
  }

  @Delete('providers/:provider/key')
  @HttpCode(204)
  async removeProviderKey(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('provider', new ParseEnumPipe(AiProvider)) provider: AiProvider,
  ) {
    await this.settings.removeProviderKey(user, organisationId, provider);
  }
}
