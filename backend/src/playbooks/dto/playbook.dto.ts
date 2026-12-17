import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  MaxLength,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateNested,
} from 'class-validator';

/** One thing done after each report: an app of the user's, and what to do with it. */
export class PlaybookStepDto {
  /** The app's key, e.g. "gmail", "slack", "telegram". */
  @IsString()
  @Length(1, 40)
  app!: string;

  /** What to do with it, e.g. "Email it to my accountant". Empty: just send me the report there. */
  @IsString()
  @MaxLength(500)
  instruction!: string;
}

/** POST /organisations/:organisationId/playbooks: gives a playbook to an agent. */
export class StartPlaybookDto {
  @IsUUID()
  agentId!: string;

  /** The catalog key, e.g. "weekly_buy". */
  @IsString()
  @Length(1, 64)
  template!: string;

  /** The fill-in sentence's values; checked against the template. Not for your own ("custom:<id>"). */
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  /** What happens after each report, in order (up to 5). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => PlaybookStepDto)
  steps?: PlaybookStepDto[];

  /** A name of the user's own for it; empty: the playbook's. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
  /** Trading playbooks: "inform" (tells you, never trades), "practice" (paper) or "live". Others: practice. */
  @IsOptional()
  @IsIn(['inform', 'practice', 'live'])
  mode?: 'inform' | 'practice' | 'live';
}

/** PATCH /organisations/:organisationId/playbooks/:id */
export class UpdatePlaybookDto {
  @IsOptional()
  @IsBoolean()
  paused?: boolean;

  /** New values for the sentence (the rest stay as they were). */
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  /** What happens after each report, in order (up to 5). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => PlaybookStepDto)
  steps?: PlaybookStepDto[];

  /** A name of the user's own for it; empty: back to the playbook's. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
  /** Trading playbooks: "inform" (tells you, never trades), "practice" (paper) or "live". Others: practice. */
  @IsOptional()
  @IsIn(['inform', 'practice', 'live'])
  mode?: 'inform' | 'practice' | 'live';
}

/** POST /organisations/:organisationId/playbooks/custom: a playbook of the user's own. */
export class CustomPlaybookDto {
  @IsString()
  @Length(1, 80)
  name!: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  summary?: string;

  /** Its blocks (When, only if, do, then); checked in custom-playbook.ts. */
  @IsObject()
  definition!: Record<string, unknown>;
}

/** PATCH /organisations/:organisationId/playbooks/custom/:id */
export class UpdateCustomPlaybookDto {
  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  summary?: string;

  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}
