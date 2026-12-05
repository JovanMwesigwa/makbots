import { IsEnum, IsOptional, Matches } from 'class-validator';
import { MODEL_ID, MODEL_ID_MESSAGE } from '../../ai/ai-providers.js';
import { AiProvider } from '../../generated/prisma/enums.js';

/** Set defaultAiProvider and defaultModel together; both null clears the default. */
export class UpdateSettingsDto {
  @IsOptional()
  @IsEnum(AiProvider)
  defaultAiProvider?: AiProvider | null;

  @IsOptional()
  @Matches(MODEL_ID, { message: MODEL_ID_MESSAGE })
  defaultModel?: string | null;
}
