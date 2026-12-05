import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { MAX_INTERVAL, REPEATS } from '../schedule-timing.js';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** POST /organisations/:organisationId/schedules */
export class CreateScheduleDto {
  @IsUUID()
  agentId!: string;

  @IsString()
  @Length(1, 80)
  name!: string;

  /** What the agent is told each time it runs. */
  @IsString()
  @Length(1, 2000)
  instruction!: string;

  @IsIn(REPEATS)
  repeat!: string;

  /** once: when (ISO, with its offset). */
  @IsOptional()
  @IsISO8601({ strict: true })
  runAt?: string;

  /** "08:00", in timeZone. */
  @IsOptional()
  @Matches(TIME, { message: 'time must be like 08:00' })
  time?: string;

  /** weekly: 0 (Sunday) to 6. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  days?: number[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  dayOfMonth?: number;

  /** interval: every how many minutes. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_INTERVAL)
  everyMinutes?: number;

  /** IANA, e.g. "Africa/Lagos". */
  @IsString()
  @Length(1, 64)
  timeZone!: string;
}

/** PATCH /organisations/:organisationId/schedules/:id: what changes. */
export class UpdateScheduleDto {
  @IsOptional()
  @IsUUID()
  agentId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(1, 2000)
  instruction?: string;

  @IsOptional()
  @IsIn(REPEATS)
  repeat?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  runAt?: string;

  @IsOptional()
  @Matches(TIME, { message: 'time must be like 08:00' })
  time?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  days?: number[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  dayOfMonth?: number;

  /** interval: every how many minutes. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_INTERVAL)
  everyMinutes?: number;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  timeZone?: string;

  @IsOptional()
  @IsBoolean()
  paused?: boolean;
}
