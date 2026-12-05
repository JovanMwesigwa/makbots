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
import { AddMemberDto } from './dto/add-member.dto.js';
import { ChangeMemberRoleDto } from './dto/change-member-role.dto.js';
import type { PublicUser } from '../users/users.service.js';
import { OrganisationsService } from './organisations.service.js';

/** Role checks live in OrganisationsService (OrganisationPolicy). */
@Controller('organisations/:organisationId/members')
@Can.Anyone()
export class MembersController {
  constructor(private readonly organisations: OrganisationsService) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.organisations.listMembers(user, organisationId);
  }

  /** Adds a registered user by email. ADMIN only. */
  @Post()
  add(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: AddMemberDto,
  ) {
    return this.organisations.addMember(
      user,
      organisationId,
      body.email,
      body.role,
    );
  }

  /** ADMIN only; the last admin can't be demoted. */
  @Patch(':userId')
  changeRole(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: ChangeMemberRoleDto,
  ) {
    return this.organisations.changeMemberRole(
      user,
      organisationId,
      userId,
      body.role,
    );
  }

  /** ADMIN removes anyone; a member may remove themselves (leave). The last admin can't leave. */
  @Delete(':userId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    await this.organisations.removeMember(user, organisationId, userId);
  }
}
