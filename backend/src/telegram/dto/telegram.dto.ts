import {
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';

export class ConnectTelegramDto {
  /** The agent that answers. */
  @IsUUID()
  agentId: string;

  /** The bot's key from BotFather, e.g. "123456789:AAH…". */
  @Trim()
  @IsString()
  @Matches(/^\d{5,20}:[A-Za-z0-9_-]{30,100}$/, {
    message:
      "That doesn't look like a key from BotFather. It's like 123456789:AAH…",
  })
  token: string;

  /** The user's IANA time zone (their browser's). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  timeZone: string;
}

export class SetTelegramAgentDto {
  @IsUUID()
  agentId: string;
}
