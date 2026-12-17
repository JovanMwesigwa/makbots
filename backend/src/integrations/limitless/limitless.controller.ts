import {
  BadRequestException,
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
import { LimitlessTrading } from './limitless-trading.js';

/** A refusal in words (a ToolInputError) as a 400, for the app to show. */
const words = <T>(run: () => Promise<T>) =>
  run().catch((error: unknown) => {
    if (error instanceof ToolInputError)
      throw new BadRequestException(error.message);
    throw error;
  });

/**
 * The signed-in user's live Limitless account in the app: making it (for
 * their Privy wallet, in one click), what's in it, forgetting it. Bets,
 * positions and rules are every venue's (../predictions).
 */
@Controller('integrations/limitless')
@Can.Anyone()
export class LimitlessController {
  constructor(private readonly trading: LimitlessTrading) {}

  @Get('account')
  account(@CurrentUser() user: PublicUser) {
    return this.trading.view(user.id);
  }

  /** Makes (or finds again) the account for the user's Privy wallet. */
  @Post('account')
  @HttpCode(200)
  connect(@CurrentUser() user: PublicUser) {
    return words(() => this.trading.connect(user.id));
  }

  /** Forgets the account here: it, and what's in the wallet, stay the user's. */
  @Delete('account')
  disconnect(@CurrentUser() user: PublicUser) {
    return this.trading.disconnect(user.id);
  }
}
