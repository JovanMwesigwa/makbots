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
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import {
  CustomPlaybookDto,
  StartPlaybookDto,
  UpdateCustomPlaybookDto,
  UpdatePlaybookDto,
} from './dto/playbook.dto.js';
import { PlaybooksService } from './playbooks.service.js';

/**
 * Playbooks: the catalog, and the ones the user has given their agents in
 * an organisation. Each is private to the user who started it.
 */
@Controller('organisations/:organisationId/playbooks')
@Can.Anyone()
export class PlaybooksController {
  constructor(private readonly playbooks: PlaybooksService) {}

  /** Every playbook there is to start: the ready-made ones, then the user's own. */
  @Get('catalog')
  catalog(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.playbooks.catalog(user, organisationId);
  }

  /** Builds a playbook of the user's own. */
  @Post('custom')
  createCustom(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: CustomPlaybookDto,
  ) {
    return this.playbooks.createCustom(user, organisationId, body);
  }

  @Patch('custom/:id')
  updateCustom(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCustomPlaybookDto,
  ) {
    return this.playbooks.updateCustom(user, organisationId, id, body);
  }

  @Delete('custom/:id')
  @HttpCode(204)
  async removeCustom(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.playbooks.removeCustom(user, organisationId, id);
  }

  /** The apps steps after a report can use: the user's connected and paired ones. */
  @Get('apps')
  apps(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.playbooks.apps(user, organisationId);
  }

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.playbooks.list(user, organisationId);
  }

  /** Gives a playbook to an agent, in practice mode. */
  @Post()
  start(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: StartPlaybookDto,
  ) {
    return this.playbooks.start(user, organisationId, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePlaybookDto,
  ) {
    return this.playbooks.update(user, organisationId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.playbooks.remove(user, organisationId, id);
  }

  /** Runs it now, whatever its timetable: what it did goes in its chat, as usual. */
  @Post(':id/run')
  @HttpCode(200)
  runNow(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.playbooks.runNow(user, organisationId, id);
  }

  @Get(':id/events')
  events(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.playbooks.events(user, organisationId, id);
  }
}
