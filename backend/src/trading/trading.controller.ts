import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { TradeOrdersService } from './trade-orders.service.js';

/**
 * The user's orders in an organisation: the ones agents placed for them on
 * exchanges that fill later, open and closed. Each is private to the user
 * whose wallet it's from (checked in the service).
 */
@Controller('organisations/:organisationId/orders')
@Can.Anyone()
export class TradingController {
  constructor(private readonly orders: TradeOrdersService) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
  ) {
    return this.orders.list(user, organisationId);
  }

  /** Cancels an open order from the user's wallet (no gas on CoW Protocol). */
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.orders.cancel(user, organisationId, id);
  }
}
