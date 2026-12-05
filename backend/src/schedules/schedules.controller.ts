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
import { CreateScheduleDto, UpdateScheduleDto } from './dto/schedule.dto.js';
import { SchedulesService } from './schedules.service.js';

/**
 * The user's schedules in an organisation: what their agents do on a
 * timetable. Each is private to the user who made it (checked in the service).
 */
@Controller('organisations/:organisationId/schedules')
@Can.Anyone()
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.schedules.list(user, organisationId);
  }

  @Post()
  create(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: CreateScheduleDto,
  ) {
    return this.schedules.create(user, organisationId, body);
  }

  /** Edits it, or pauses it (`paused`) and sets it going again. */
  @Patch(':id')
  update(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateScheduleDto,
  ) {
    return this.schedules.update(user, organisationId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.schedules.remove(user, organisationId, id);
  }

  /** Runs it now; its timetable carries on as it was. */
  @Post(':id/run')
  @HttpCode(200)
  runNow(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.schedules.runNow(user, organisationId, id);
  }

  /** Its latest runs, and how each went. */
  @Get(':id/runs')
  runs(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.schedules.runs(user, organisationId, id);
  }
}
