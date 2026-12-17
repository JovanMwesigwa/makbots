import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ToolInputError } from '../integration-tools.js';
import {
  CancelOrderDto,
  ClosePositionDto,
  OpenPositionDto,
  PerpsPauseDto,
  PerpsRulesDto,
  PositionTpslDto,
  IdeaPickDto,
  StartIdeaDto,
} from './dto/perps-rules.dto.js';
import { HYPERLIQUID } from './hyperliquid.integration.js';
import { Hyperliquid, VENUE } from './hyperliquid.service.js';
import { PerpsRulesService } from './perps-rules.service.js';
import {
  DEFAULT_CANDLES,
  INTERVALS,
  MAX_CANDLES,
  summarize,
  type Interval,
} from './hyperliquid-candles.js';
import { PerpsStrategies } from './perps-strategies.js';
import { PerpsWatcher } from './perps-watch.js';
import { BadRequestException } from '@nestjs/common';

/**
 * The signed-in user's Hyperliquid account in the app: positions and
 * orders, closing and TP/SL by hand, and each agent's trading rules.
 * The user's own actions here aren't held to an agent's rules.
 */
@Controller('integrations/hyperliquid')
@Can.Anyone()
export class HyperliquidController {
  constructor(
    private readonly hyperliquid: Hyperliquid,
    private readonly rules: PerpsRulesService,
    private readonly strategies: PerpsStrategies,
    private readonly watcher: PerpsWatcher,
  ) {}

  /** The latest closed positions opened through makbots, with how each turned out. */
  @Get('positions/closed')
  closedPositions(@CurrentUser() user: PublicUser) {
    return this.watcher.closed(user.id);
  }

  /** The account now (null without a Privy wallet). */
  @Get('account')
  async account(@CurrentUser() user: PublicUser) {
    const has = await this.hyperliquid.address(user.id).then(
      () => true,
      () => false,
    );
    return has
      ? { account: await this.words(() => this.hyperliquid.account(user.id)) }
      : { account: null };
  }

  /** Every exchange's markets, and the exchanges' names (for picking a market). */
  @Get('markets/all')
  async allMarkets() {
    return this.words(async () => {
      const [exchanges, markets] = await Promise.all([
        this.hyperliquid.exchanges(),
        this.hyperliquid.allMarkets(),
      ]);
      return { exchanges, markets };
    });
  }

  /** The markets on one of Hyperliquid's exchanges ("" for the main one). */
  @Get('markets')
  markets(@Query('dex') dex?: string) {
    return this.words(() => this.hyperliquid.markets(dex ?? ''));
  }

  /** A market's candles and what they say (for the chart card's intervals). */
  @Get('candles')
  candles(
    @Query('market') market?: string,
    @Query('interval') interval?: string,
    @Query('count') count?: string,
  ) {
    if (!market || market.length > 40)
      throw new BadRequestException('Give a market, e.g. BTC.');
    const chosen = (interval ?? '1h') as Interval;
    if (!INTERVALS.includes(chosen))
      throw new BadRequestException(
        `The interval must be one of ${INTERVALS.join(', ')}.`,
      );
    const n = count === undefined ? DEFAULT_CANDLES : Number(count);
    if (!Number.isInteger(n) || n < 20 || n > MAX_CANDLES)
      throw new BadRequestException(
        `Count must be a whole number from 20 to ${MAX_CANDLES}.`,
      );
    return this.words(async () => {
      const found = await this.hyperliquid.candles(market, chosen, n);
      return { ...found, summary: summarize(found.candles) };
    });
  }

  /** A market's order book now: the best levels each side (for the order ticket). */
  @Get('book')
  book(@Query('market') market?: string) {
    if (!market || market.length > 40)
      throw new BadRequestException('Give a market, e.g. BTC.');
    return this.words(() => this.hyperliquid.book(market, 8));
  }

  /** The agents with access, and each one's rules (null: not set, so it can't open positions). */
  @Get('rules')
  rulesList(@CurrentUser() user: PublicUser) {
    return this.rules.list(user.id, HYPERLIQUID.key, VENUE);
  }

  @Put('rules/:agentId')
  async setRules(
    @CurrentUser() user: PublicUser,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: PerpsRulesDto,
  ) {
    const rules = await this.words(() => this.hyperliquid.checkedRules(body));
    return { rules: await this.rules.set(user.id, agentId, VENUE, rules) };
  }

  /** Removes an agent's rules: it can't open positions until they're set again. */
  @Delete('rules/:agentId')
  async clearRules(
    @CurrentUser() user: PublicUser,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return { rules: await this.rules.set(user.id, agentId, VENUE, null) };
  }

  /** The strategies agents set up for the user, newest first. */
  @Get('strategies')
  async strategiesList(@CurrentUser() user: PublicUser) {
    return { strategies: await this.strategies.list(user.id) };
  }

  /** Starts a trade idea from its card in the chat, on paper or live (the tap is the approval). */
  @Post('ideas/start')
  @HttpCode(200)
  startIdea(@CurrentUser() user: PublicUser, @Body() body: StartIdeaDto) {
    return this.words(() => this.strategies.startIdea(user.id, body));
  }

  /** What starting an idea live needs now: the wallet, the margin, and the deposit (or where to send USDC) that covers it. */
  @Post('ideas/live-plan')
  @HttpCode(200)
  livePlan(@CurrentUser() user: PublicUser, @Body() body: IdeaPickDto) {
    return this.words(() => this.strategies.livePlan(user.id, body));
  }

  /** Moves the USDC an idea's live start needs from the wallet to Hyperliquid (the tap is the approval). */
  @Post('ideas/fund')
  @HttpCode(200)
  fundIdea(@CurrentUser() user: PublicUser, @Body() body: IdeaPickDto) {
    return this.words(() => this.strategies.fundIdea(user.id, body));
  }

  /** Cancels a strategy (a paper position closes at the price now; a live one stops trailing). */
  @Post('strategies/:id/cancel')
  @HttpCode(200)
  cancelStrategy(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.words(() => this.strategies.cancel(user.id, id));
  }

  /** Pauses (or resumes) new positions for every agent. */
  @Post('pause')
  @HttpCode(200)
  pause(@CurrentUser() user: PublicUser, @Body() body: PerpsPauseDto) {
    return this.rules.pauseAll(user.id, VENUE, body.paused);
  }

  /** The user opens a position themselves: they're the approver, so it opens at once (no agent rules: they're the agents'). */
  @Post('positions/open')
  @HttpCode(200)
  openPosition(@CurrentUser() user: PublicUser, @Body() body: OpenPositionDto) {
    return this.words(() => this.hyperliquid.openByUser(user.id, body));
  }

  @Post('positions/close')
  @HttpCode(200)
  close(@CurrentUser() user: PublicUser, @Body() body: ClosePositionDto) {
    return this.words(() => this.hyperliquid.close(user.id, body));
  }

  @Post('positions/close-all')
  @HttpCode(200)
  closeAll(@CurrentUser() user: PublicUser) {
    return this.words(() => this.hyperliquid.closeAll(user.id));
  }

  @Post('positions/tpsl')
  @HttpCode(200)
  tpsl(@CurrentUser() user: PublicUser, @Body() body: PositionTpslDto) {
    return this.words(() => this.hyperliquid.setTpsl(user.id, null, body));
  }

  @Post('orders/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: PublicUser, @Body() body: CancelOrderDto) {
    return this.words(() => this.hyperliquid.cancel(user.id, null, body));
  }

  /** Hyperliquid's refusals, said as they are: a 400 with the reason. */
  private async words<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof ToolInputError)
        throw new BadRequestException(error.message);
      throw error;
    }
  }
}
