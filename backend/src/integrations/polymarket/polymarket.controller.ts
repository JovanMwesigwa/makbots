import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ToolInputError } from '../integration-tools.js';
import {
  CardBetDto,
  PolymarketConnectDto,
  PredictionPauseDto,
  PredictionRulesDto,
} from './dto/polymarket-live.dto.js';
import { PolymarketCardBets } from './polymarket-card-bets.js';
import { PolymarketLive } from './polymarket-live.js';
import { PolymarketSettler } from './polymarket-settle.js';
import { Polymarket } from './polymarket.service.js';

/** A refusal in words (a ToolInputError) as a 400, for the app to show. */
const words = <T>(run: () => Promise<T>) =>
  run().catch((error: unknown) => {
    if (error instanceof ToolInputError)
      throw new BadRequestException(error.message);
    throw error;
  });

/**
 * The signed-in user's Polymarket in the app: their positions (paper and
 * live) and selling one by hand, their live account (connected with their
 * Builder API key) and each agent's betting rules. The user's own actions
 * here aren't held to an agent's rules.
 */
@Controller('integrations/polymarket')
@Can.Anyone()
export class PolymarketController {
  constructor(
    private readonly polymarket: Polymarket,
    private readonly live: PolymarketLive,
    private readonly cardBets: PolymarketCardBets,
    private readonly settler: PolymarketSettler,
  ) {}

  /** A bet from an odds card in the chat, on paper or live (the tap is the approval). */
  @Post('bets')
  @HttpCode(200)
  bet(@CurrentUser() user: PublicUser, @Body() body: CardBetDto) {
    return words(() => this.cardBets.place(user.id, body));
  }

  /** The bets, with any whose market is decided settled first (won, lost or split). */
  @Get('positions')
  async positions(@CurrentUser() user: PublicUser) {
    await this.settler.beforeRead(user.id);
    return this.polymarket.positions(user.id);
  }

  /** Sells a position: paper on paper, live at market. */
  @Post('positions/:id/sell')
  @HttpCode(200)
  async sell(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { open } = await this.polymarket.positions(user.id);
    const live = open.find((p) => p.id === id && !p.paper);
    return words(() =>
      live
        ? this.live.sell(user.id, id)
        : this.polymarket.paperSell(user.id, id),
    );
  }

  @Get('account')
  account(@CurrentUser() user: PublicUser) {
    return this.live.view(user.id);
  }

  /** Connects (or finishes setting up) the live account with the user's Builder API key. */
  @Post('account')
  @HttpCode(200)
  connect(@CurrentUser() user: PublicUser, @Body() body: PolymarketConnectDto) {
    return words(() => this.live.connect(user.id, body));
  }

  /** Forgets the keys. The Deposit Wallet and what's in it stay the user's, on Polymarket. */
  @Delete('account')
  disconnect(@CurrentUser() user: PublicUser) {
    return this.live.disconnect(user.id);
  }

  @Get('rules')
  rules(@CurrentUser() user: PublicUser) {
    return this.live.allRules(user.id);
  }

  @Put('rules/:agentId')
  async setRules(
    @CurrentUser() user: PublicUser,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: PredictionRulesDto,
  ) {
    return {
      rules: await words(() => this.live.setRules(user.id, agentId, body)),
    };
  }

  @Delete('rules/:agentId')
  clearRules(
    @CurrentUser() user: PublicUser,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.live.clearRules(user.id, agentId);
  }

  @Post('rules/:agentId/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: PublicUser,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: PredictionPauseDto,
  ) {
    return this.live.pause(user.id, agentId, body.paused);
  }
}
