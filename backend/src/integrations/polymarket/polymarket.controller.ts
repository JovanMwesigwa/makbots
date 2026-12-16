import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ToolInputError } from '../integration-tools.js';
import { Polymarket } from './polymarket.service.js';

/** The signed-in user's Polymarket paper positions in the app, and selling one by hand. */
@Controller('integrations/polymarket')
@Can.Anyone()
export class PolymarketController {
  constructor(private readonly polymarket: Polymarket) {}

  @Get('positions')
  positions(@CurrentUser() user: PublicUser) {
    return this.polymarket.positions(user.id);
  }

  @Post('positions/:id/sell')
  @HttpCode(200)
  sell(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.polymarket.paperSell(user.id, id).catch((error: unknown) => {
      if (error instanceof ToolInputError)
        throw new BadRequestException(error.message);
      throw error;
    });
  }
}
