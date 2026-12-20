import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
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
  type SessionRole,
} from '../session-book.js';
import { SessionRulesDto } from './start-session.dto.js';

/** POST /organisations/:organisationId/trading-strategies — saves a session's setup as the user's own strategy. */
export class SaveStrategyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  summary?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(MIN_BUDGET_USD)
  @Max(MAX_BUDGET_USD)
  budgetUsd: number;

  @IsInt()
  @Min(MIN_SESSION_MINUTES)
  @Max(MAX_SESSION_HOURS * 60)
  minutes: number;

  @ValidateNested()
  @Type(() => SessionRulesDto)
  rules: SessionRulesDto;

  /** What each role does, by role: "scout", "analyst", "risk", "trader". */
  @IsOptional()
  @IsObject()
  briefs?: Partial<Record<SessionRole, string>>;
}
