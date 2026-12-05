import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  IsEnum,
  IsOptional,
  IsIn,
} from 'class-validator';
import { MODEL_ID, MODEL_ID_MESSAGE } from '../../ai/ai-providers.js';
import { AiProvider } from '../../generated/prisma/enums.js';
import { Trim } from '../../common/transforms/normalize.js';
import { NormalizeToolKeys } from '../../common/transforms/tools.js';
import { CHARACTER_MESSAGE, CHARACTERS } from '../characters.js';
import { TOOL_KEY, TOOL_KEY_MESSAGE } from './create-agent.dto.js';

const present = (_: object, value: unknown) => value !== undefined;

/**
 * Any subset of the fields; none may be null. Written out rather than
 * PartialType(), whose @IsOptional() would let null through to required columns.
 * Use "" to clear instructions or memory, and [] to remove every tool.
 */
export class UpdateAgentDto {
  @ValidateIf(present)
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name?: string;

  @ValidateIf(present)
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  role?: string;

  @ValidateIf(present)
  @IsString()
  @MaxLength(20_000)
  instructions?: string;

  @ValidateIf(present)
  @IsString()
  @MaxLength(50_000)
  memory?: string;

  @ValidateIf(present)
  @NormalizeToolKeys()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Matches(TOOL_KEY, { each: true, message: TOOL_KEY_MESSAGE })
  tools?: string[];

  /** The character it looks like (a key from CHARACTERS). */
  @ValidateIf(present)
  @IsIn(CHARACTERS, { message: CHARACTER_MESSAGE })
  avatar?: string;

  /** Display order; lower comes first. */
  @ValidateIf(present)
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;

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
