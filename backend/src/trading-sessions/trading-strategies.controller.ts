import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { SaveStrategyDto } from './dto/save-strategy.dto.js';
import { TradingStrategiesService } from './trading-strategies.service.js';

/** Trading strategies to start a session from: ours, and the user's own. */
@Controller('organisations/:organisationId/trading-strategies')
@Can.Anyone()
export class TradingStrategiesController {
  constructor(private readonly strategies: TradingStrategiesService) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.strategies.list(user, organisationId);
  }

  @Post()
  save(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Body() body: SaveStrategyDto,
  ) {
    return this.strategies.save(user, organisationId, body);
  }

  @Delete(':strategyId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('strategyId', ParseUUIDPipe) strategyId: string,
  ) {
    await this.strategies.remove(user, organisationId, strategyId);
  }
}
