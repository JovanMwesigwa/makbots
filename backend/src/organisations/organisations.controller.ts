import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  ParseUUIDPipe,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { CreateOrganisationDto } from './dto/create-organisation.dto.js';
import { UpdateOrganisationDto } from './dto/update-organisation.dto.js';
import type { PublicUser } from '../users/users.service.js';
import { OrganisationPolicy } from './organisation.policy.js';
import { OrganisationsService } from './organisations.service.js';

/** Role checks live in OrganisationsService (OrganisationPolicy), so every caller of the service gets them. */
@Controller('organisations')
export class OrganisationsController {
  constructor(private readonly organisations: OrganisationsService) {}

  @Post()
  @Can(OrganisationPolicy, 'create')
  create(@CurrentUser() user: PublicUser, @Body() body: CreateOrganisationDto) {
    return this.organisations.create(user, body);
  }

  /** The caller's organisations, each with the caller's `role`. */
  @Get()
  @Can.Anyone()
  list(@CurrentUser() user: PublicUser) {
    return this.organisations.listForUser(user);
  }

  @Get(':organisationId')
  @Can.Anyone()
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.organisations.findOne(user, organisationId);
  }

  @Patch(':organisationId')
  @Can.Anyone()
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: UpdateOrganisationDto,
  ) {
    return this.organisations.update(user, organisationId, body);
  }

  @Delete(':organisationId')
  @Can.Anyone()
  @HttpCode(204)
  async delete(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    await this.organisations.delete(user, organisationId);
  }
}
