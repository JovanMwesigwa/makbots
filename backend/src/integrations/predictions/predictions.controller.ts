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
  BestBetDto,
  CardBetDto,
  QuoteDto,
  PredictionPauseDto,
  PredictionRulesDto,
} from './dto/predictions.dto.js';
import { PredictionCardBets } from './prediction-card-bets.js';
import { PredictionCompare } from './prediction-compare.js';
import { PredictionLive } from './prediction-live.js';
import { PredictionSettler } from './prediction-settle.js';
import { PredictionVenues } from './prediction-venues.js';
import { Predictions } from './predictions.service.js';

/** A refusal in words (a ToolInputError) as a 400, for the app to show. */
const words = <T>(run: () => Promise<T>) =>
  run().catch((error: unknown) => {
    if (error instanceof ToolInputError)
      throw new BadRequestException(error.message);
    throw error;
  });

/**
 * The signed-in user's prediction markets in the app, on every venue:
 * their positions (paper and live) and selling one by hand, bets from the
 * chat's odds cards, and each agent's betting rules per venue. The user's
 * own actions here aren't held to an agent's rules. Each venue's account
 * (connecting it) is the venue's own controller.
 */
@Controller('integrations/predictions')
@Can.Anyone()
export class PredictionsController {
  constructor(
    private readonly predictions: Predictions,
    private readonly live: PredictionLive,
    private readonly cardBets: PredictionCardBets,
    private readonly settler: PredictionSettler,
    private readonly venues: PredictionVenues,
    private readonly compare: PredictionCompare,
  ) {}

  /** The venues, and which take live bets. */
  @Get('venues')
  venueList() {
    return this.venues.all().map((v) => ({
      key: v.key,
      name: v.name,
      live: Boolean(v.live),
      categories: v.categories,
    }));
  }

  /** A bet from an odds card in the chat, on paper or live (the tap is the approval). */
  @Post('bets')
  @HttpCode(200)
  bet(@CurrentUser() user: PublicUser, @Body() body: CardBetDto) {
    return words(() => this.cardBets.place(user.id, body));
  }

  /** What an amount buys of the same bet on each venue now (a compare card's bet form). */
  @Post('quotes')
  @HttpCode(200)
  quotes(@Body() body: QuoteDto) {
    return words(() => this.compare.bestPrice(body.legs, body.amountUsd));
  }

  /** A bet from a compare card, placed where it buys the most shares (the tap is the approval). */
  @Post('bets/best')
  @HttpCode(200)
  bestBet(@CurrentUser() user: PublicUser, @Body() body: BestBetDto) {
    return words(() => this.cardBets.placeBest(user.id, body));
  }

  /** The bets on every venue, with any whose market is decided settled first (won, lost or split). */
  @Get('positions')
  async positions(@CurrentUser() user: PublicUser) {
    await this.settler.beforeRead(user.id);
    return this.predictions.positions(user.id);
  }

  /** Sells a position: paper on paper, live at market. */
  @Post('positions/:id/sell')
  @HttpCode(200)
  async sell(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { open } = await this.predictions.positions(user.id);
    const live = open.find((p) => p.id === id && !p.paper);
    return words(() =>
      live
        ? this.live.sell(user.id, id)
        : this.predictions.paperSell(user.id, id),
    );
  }

  @Get(':venue/rules')
  rules(@CurrentUser() user: PublicUser, @Param('venue') venue: string) {
    return words(() => this.live.allRules(user.id, venue));
  }

  @Put(':venue/rules/:agentId')
  async setRules(
    @CurrentUser() user: PublicUser,
    @Param('venue') venue: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: PredictionRulesDto,
  ) {
    return {
      rules: await words(() =>
        this.live.setRules(user.id, agentId, venue, body),
      ),
    };
  }

  @Delete(':venue/rules/:agentId')
  clearRules(
    @CurrentUser() user: PublicUser,
    @Param('venue') venue: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.live.clearRules(user.id, agentId, venue);
  }

  @Post(':venue/rules/:agentId/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: PublicUser,
    @Param('venue') venue: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: PredictionPauseDto,
  ) {
    return this.live.pause(user.id, agentId, venue, body.paused);
  }
}
