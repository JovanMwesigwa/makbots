import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  IsEnum,
  IsIn,
} from 'class-validator';
import { MODEL_ID, MODEL_ID_MESSAGE } from '../../ai/ai-providers.js';
import { AiProvider } from '../../generated/prisma/enums.js';
import { Trim } from '../../common/transforms/normalize.js';
import { NormalizeToolKeys } from '../../common/transforms/tools.js';
import { CHARACTER_MESSAGE, CHARACTERS } from '../characters.js';

/** Tool and app keys look like `gmail`, `google_calendar`, `web_search`. */
export const TOOL_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const TOOL_KEY_MESSAGE =
  'each tool must be a key like "gmail" or "google_calendar" (lowercase letters, digits, _ or -)';

export class CreateAgentDto {
  /** Unique within the organisation. */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  role: string;

  /** The character it looks like (a key from CHARACTERS). */
  @IsOptional()
  @IsIn(CHARACTERS, { message: CHARACTER_MESSAGE })
  avatar?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  instructions?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  memory?: string;

  @IsOptional()
  @NormalizeToolKeys()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Matches(TOOL_KEY, { each: true, message: TOOL_KEY_MESSAGE })
  tools?: string[];

  /**
   * The agent's own provider and model, set together; both null = use the
   * organisation's default from app settings.
   */
  @IsOptional()
  @IsEnum(AiProvider)
  aiProvider?: AiProvider | null;

  @IsOptional()
  @Matches(MODEL_ID, { message: MODEL_ID_MESSAGE })
  model?: string | null;
}
