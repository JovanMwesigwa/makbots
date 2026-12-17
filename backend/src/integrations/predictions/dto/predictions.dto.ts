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

/** PUT /integrations/predictions/:venue/rules/:agentId — every rule, set by the user. */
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

/** POST /integrations/predictions/:venue/rules/:agentId/pause */
export class PredictionPauseDto {
  @IsBoolean()
  paused!: boolean;
}

/** POST /integrations/predictions/bets — a bet placed from an odds card in the chat (the tap is the approval). */
export class CardBetDto {
  @IsUUID()
  messageId!: string;

  @IsString()
  @MaxLength(200)
  toolCallId!: string;

  /** The market's id on its venue: a Polymarket number, a Limitless slug… */
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,120}$/)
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
