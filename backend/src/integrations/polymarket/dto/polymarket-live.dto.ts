import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AUTONOMY, RULES_CEILING_USD } from '../prediction-rules.js';

/** POST /integrations/polymarket/account — the Builder API key the user made on polymarket.com. */
export class PolymarketConnectDto {
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  key!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(500)
  secret!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(500)
  passphrase!: string;
}

/** PUT /integrations/polymarket/rules/:agentId — every rule, set by the user. */
export class PredictionRulesDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(RULES_CEILING_USD)
  maxBetUsd!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(RULES_CEILING_USD)
  maxDailyUsd!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(RULES_CEILING_USD)
  maxOpenUsd!: number;

  @IsIn(AUTONOMY)
  autonomy!: (typeof AUTONOMY)[number];

  @IsOptional()
  @IsBoolean()
  paused?: boolean;
}

/** POST /integrations/polymarket/rules/:agentId/pause */
export class PredictionPauseDto {
  @IsBoolean()
  paused!: boolean;
}

/** POST /integrations/polymarket/bets — a bet placed from an odds card in the chat (the tap is the approval). */
export class CardBetDto {
  @IsUUID()
  messageId!: string;

  @IsString()
  @MaxLength(200)
  toolCallId!: string;

  @IsString()
  @Matches(/^\d{1,12}$/)
  marketId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  outcome!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10_000)
  amountUsd!: number;

  @IsBoolean()
  paper!: boolean;
}
