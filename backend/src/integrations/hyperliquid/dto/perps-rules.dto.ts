import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { AUTONOMY, MARGIN_MODES, SIDES } from '../perps-rules.js';

const USD = /^\d+(\.\d{1,2})?$/;
const USD_MESSAGE = 'must be an amount in USD, like 500 or 12.50';

/** PUT /integrations/hyperliquid/rules/:agentId — every rule, set by the user (none has a default). */
export class PerpsRulesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  markets!: string[];

  @IsIn(SIDES)
  sides!: (typeof SIDES)[number];

  @IsIn(MARGIN_MODES)
  marginMode!: (typeof MARGIN_MODES)[number];

  @IsInt()
  @Min(1)
  @Max(100)
  maxLeverage!: number;

  @Matches(USD, { message: `maxPositionUsd ${USD_MESSAGE}` })
  maxPositionUsd!: string;

  @Matches(USD, { message: `maxTotalUsd ${USD_MESSAGE}` })
  maxTotalUsd!: string;

  @IsInt()
  @Min(1)
  @Max(50)
  maxOpenPositions!: number;

  @Matches(USD, { message: `dailyLossUsd ${USD_MESSAGE}` })
  dailyLossUsd!: string;

  @IsBoolean()
  requireStopLoss!: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(USD, { message: `maxLossPerTradeUsd ${USD_MESSAGE}` })
  maxLossPerTradeUsd?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  strategy?: string | null;

  @IsOptional()
  @IsBoolean()
  paused?: boolean;

  /** autopilot (the default) or ask: whether new positions and strategies wait for approval. */
  @IsOptional()
  @IsIn(AUTONOMY)
  autonomy?: (typeof AUTONOMY)[number];
}

/** POST /integrations/hyperliquid/pause — pause (or resume) new positions for every agent. */
export class PerpsPauseDto {
  @IsBoolean()
  paused!: boolean;
}

const PRICE = /^\d+(\.\d+)?$/;
const PRICE_MESSAGE = 'must be a price, like 97000 or 2650.5';

/** POST /integrations/hyperliquid/positions/open — a position the user opens themselves, in the app. */
export class OpenPositionDto {
  @IsString()
  @MaxLength(40)
  market!: string;

  @IsIn(['long', 'short'])
  side!: 'long' | 'short';

  /** What it's worth in USD, or (size) in the market's units: one of them. */
  @IsOptional()
  @Matches(USD, { message: `sizeUsd ${USD_MESSAGE}` })
  sizeUsd?: string;

  @IsOptional()
  @Matches(PRICE, { message: 'size must be a number, like 0.01' })
  size?: string;

  @IsInt()
  @Min(1)
  @Max(100)
  leverage!: number;

  @IsIn(MARGIN_MODES)
  marginMode!: (typeof MARGIN_MODES)[number];

  @IsOptional()
  @Matches(PRICE, { message: `limitPrice ${PRICE_MESSAGE}` })
  limitPrice?: string;

  @IsOptional()
  @Matches(PRICE, { message: `takeProfit ${PRICE_MESSAGE}` })
  takeProfit?: string;

  @IsOptional()
  @Matches(PRICE, { message: `stopLoss ${PRICE_MESSAGE}` })
  stopLoss?: string;
}

/** POST /integrations/hyperliquid/positions/close — close a position, all of it or a percentage. */
export class ClosePositionDto {
  @IsString()
  @MaxLength(40)
  market!: string;

  @IsOptional()
  @Min(1)
  @Max(100)
  percent?: number;
}

/** POST /integrations/hyperliquid/positions/tpsl — set a position's take profit / stop loss ("none" removes). */
export class PositionTpslDto {
  @IsString()
  @MaxLength(40)
  market!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  takeProfit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  stopLoss?: string;
}

/** POST /integrations/hyperliquid/orders/cancel — cancel a waiting order. */
export class CancelOrderDto {
  @IsString()
  @MaxLength(40)
  market!: string;

  @IsInt()
  @Min(0)
  orderId!: number;
}

/** POST /integrations/hyperliquid/ideas/start — an idea card's Paper or Live button. */
/** An idea on a card in the chat. */
export class IdeaPickDto {
  @IsUUID()
  messageId!: string;

  @IsString()
  @MaxLength(200)
  toolCallId!: string;

  @IsString()
  @MaxLength(80)
  ideaId!: string;
}

export class StartIdeaDto extends IdeaPickDto {
  @IsBoolean()
  paper!: boolean;
}
