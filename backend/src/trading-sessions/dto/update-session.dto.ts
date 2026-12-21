import { Type } from 'class-transformer';
import {
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { MAX_SESSION_HOURS, MIN_SESSION_MINUTES } from '../session-book.js';
import { SessionRulesDto } from './start-session.dto.js';

/**
 * PATCH /organisations/:organisationId/trading-sessions/:sessionId — the
 * user changes a running session: its limits and risk level (all of them,
 * as they should be now; no riskLevel turns it off), each agent's words,
 * and how long it runs (from its start). Mode, budget and roles stay.
 */
export class UpdateSessionDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => SessionRulesDto)
  rules?: SessionRulesDto;

  /** By agent id: what each is there to do ("" puts back its role's own words). */
  @IsOptional()
  @IsObject()
  briefs?: Record<string, string>;

  @IsOptional()
  @IsInt()
  @Min(MIN_SESSION_MINUTES)
  @Max(MAX_SESSION_HOURS * 60)
  minutes?: number;
}
