import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ToolInputError } from '../integration-tools.js';
import { PolymarketConnectDto } from './dto/polymarket-live.dto.js';
import { PolymarketTrading } from './polymarket-trading.js';

/** A refusal in words (a ToolInputError) as a 400, for the app to show. */
const words = <T>(run: () => Promise<T>) =>
  run().catch((error: unknown) => {
    if (error instanceof ToolInputError)
      throw new BadRequestException(error.message);
    throw error;
  });

/**
 * The signed-in user's live Polymarket account in the app: connecting it
 * with their Builder API key, what's in it, forgetting it. Bets, positions
 * and rules are every venue's (../predictions/predictions.controller.ts).
 */
@Controller('integrations/polymarket')
@Can.Anyone()
export class PolymarketController {
  constructor(private readonly trading: PolymarketTrading) {}

  @Get('account')
  account(@CurrentUser() user: PublicUser) {
    return this.trading.view(user.id);
  }

  /** Connects (or finishes setting up) the live account with the user's Builder API key. */
  @Post('account')
  @HttpCode(200)
  connect(@CurrentUser() user: PublicUser, @Body() body: PolymarketConnectDto) {
    return words(() => this.trading.connect(user.id, body));
  }

  /** Forgets the keys. The Deposit Wallet and what's in it stay the user's, on Polymarket. */
  @Delete('account')
  disconnect(@CurrentUser() user: PublicUser) {
    return this.trading.disconnect(user.id);
  }
}
