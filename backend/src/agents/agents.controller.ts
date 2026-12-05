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
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { AgentsService } from './agents.service.js';
import { ApprovalModeDto } from './dto/approval-mode.dto.js';
import { CreateAgentDto } from './dto/create-agent.dto.js';
import { UpdateAgentDto } from './dto/update-agent.dto.js';

/** Role checks live in AgentsService (OrganisationPolicy): members read, ADMINs write. */
@Controller('organisations/:organisationId/agents')
@Can.Anyone()
export class AgentsController {
  constructor(private readonly agents: AgentsService) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.agents.list(user, organisationId);
  }

  @Post()
  create(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: CreateAgentDto,
  ) {
    return this.agents.create(user, organisationId, body);
  }

  @Get(':agentId')
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.agents.findOne(user, organisationId, agentId);
  }

  @Patch(':agentId')
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: UpdateAgentDto,
  ) {
    return this.agents.update(user, organisationId, agentId, body);
  }

  /** The signed-in user's own choice: ask before acting, or always allow. */
  @Get(':agentId/approvals')
  approvalMode(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.agents.approvalMode(user, organisationId, agentId);
  }

  @Put(':agentId/approvals')
  setApprovalMode(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: ApprovalModeDto,
  ) {
    return this.agents.setApprovalMode(
      user,
      organisationId,
      agentId,
      body.mode,
    );
  }

  @Delete(':agentId')
  @HttpCode(204)
  async delete(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    await this.agents.delete(user, organisationId, agentId);
  }
}
