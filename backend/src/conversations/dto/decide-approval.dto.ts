import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';

/** The user's answer to something an agent asked to do. */
export class DecideApprovalDto {
  @IsBoolean()
  approved!: boolean;

  /** Why not (passed on to the agent). */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason?: string;

  /**
   * The text approved, as the user edited it (an email's body). Only for
   * actions that can be edited, and only when approving.
   */
  @IsOptional()
  @IsString()
  @MaxLength(20_000, { message: 'Keep it under 20,000 characters.' })
  body?: string;

  /** Which of the options the agent offered the user picked (a time's id). Only when approving. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  choice?: string;

  /**
   * Fields of the action's input, as the user changed them (a schedule's
   * timetable). Only for actions that can be edited (each checks its own),
   * and only when approving.
   */
  @IsOptional()
  @IsObject()
  input?: Record<string, unknown>;

  /** Approving, and letting the agent do routine actions without asking from now on (its "Always allow"). */
  @IsOptional()
  @IsBoolean()
  alwaysAllow?: boolean;
}
