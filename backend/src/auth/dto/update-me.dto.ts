import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { NormalizeEmail, Trim } from '../../common/transforms/normalize.js';
import { Onboarding } from '../../generated/prisma/enums.js';

export class UpdateMeDto {
  /** May be left out, but not set to null. */
  @ValidateIf((_, value) => value !== undefined)
  @NormalizeEmail()
  @IsEmail()
  email?: string;

  /** null clears the name. */
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string | null;

  /** The setup step the user is on; null when they're through. */
  @IsOptional()
  @IsEnum(Onboarding)
  onboarding?: Onboarding | null;

  /** Chats pinned to the top of the sidebar (agent or team chat ids), most recent first. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50, { message: 'Pin at most 50 chats.' })
  @IsUUID('4', { each: true })
  pinnedChats?: string[];

  /** The sidebar's other chats in the order the user dragged them to (agent or team chat ids). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200, { message: 'Order at most 200 chats.' })
  @IsUUID('4', { each: true })
  chatOrder?: string[];
}
