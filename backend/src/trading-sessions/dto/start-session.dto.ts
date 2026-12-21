import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAX_BUDGET_USD,
  MAX_SESSION_HOURS,
  MIN_BUDGET_USD,
  MIN_SESSION_MINUTES,
  RULE_LIMITS,
  SESSION_MODES,
  type SessionMode,
  type SessionRole,
} from '../session-book.js';

/** The session's limits (session-book.ts, SessionRules). */
export class SessionRulesDto {
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ArrayMaxSize(12)
  markets: string[];

  @IsInt()
  @Min(RULE_LIMITS.maxLeverage[0])
  @Max(RULE_LIMITS.maxLeverage[1])
  maxLeverage: number;

  @IsNumber()
  @Min(RULE_LIMITS.stopLossPercent[0])
  @Max(RULE_LIMITS.stopLossPercent[1])
  stopLossPercent: number;

  @IsInt()
  @Min(RULE_LIMITS.maxOpenPositions[0])
  @Max(RULE_LIMITS.maxOpenPositions[1])
  maxOpenPositions: number;

  @IsNumber()
  @Min(RULE_LIMITS.maxTradePercent[0])
  @Max(RULE_LIMITS.maxTradePercent[1])
  maxTradePercent: number;

  @IsNumber()
  @Min(RULE_LIMITS.maxDrawdownPercent[0])
  @Max(RULE_LIMITS.maxDrawdownPercent[1])
  maxDrawdownPercent: number;

  /** 0 (careful) to 100 (aggressive): what the code lets through (riskGuards). Unset: no risk checks. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  riskLevel?: number;
}

/** POST /organisations/:organisationId/trading-sessions — starts one in one of the user's group chats. */
export class StartSessionDto {
  /** The group chat it runs in. */
  @IsUUID('4')
  teamChatId: string;

  @IsIn(SESSION_MODES)
  mode: SessionMode;

  /** The USDC put up. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(MIN_BUDGET_USD)
  @Max(MAX_BUDGET_USD)
  budgetUsd: number;

  /** How long it runs. */
  @IsInt()
  @Min(MIN_SESSION_MINUTES)
  @Max(MAX_SESSION_HOURS * 60)
  minutes: number;

  @ValidateNested()
  @Type(() => SessionRulesDto)
  rules: SessionRulesDto;

  /** Each member's role, by agent id: "scout", "analyst", "risk" or "trader". */
  @IsObject()
  roles: Record<string, SessionRole>;

  /** What each member is there to do, in the user's words, by agent id (a role's own text when left out). */
  @IsOptional()
  @IsObject()
  briefs?: Record<string, string>;

  /** The user's IANA time zone (their browser's). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  timeZone: string;
}
