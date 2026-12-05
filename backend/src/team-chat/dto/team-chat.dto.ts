import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';

/** Renames the team chat, or changes who's in it. */
export class UpdateTeamChatDto {
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Give the chat a name.' })
  @MaxLength(60, { message: 'Keep the name under 60 characters.' })
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Keep at least one agent in the chat.' })
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  agentIds?: string[];
}
