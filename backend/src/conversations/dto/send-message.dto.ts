import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsTimeZone,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';

/**
 * The user's new message. Only its text: the server keeps the history
 * (https://docs.nestjs.com/tutorials/ai-chat-backend), so the browser can't
 * rewrite earlier messages or add answers of its own.
 */
export class SendMessageDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Write a message.' })
  @MaxLength(20_000, { message: 'Keep a message under 20,000 characters.' })
  text!: string;

  /** The browser's IANA time zone (e.g. "Europe/London"), so the agent knows the user's date and time. */
  @IsOptional()
  @IsTimeZone()
  timeZone?: string;
}

/** Writing a failed or stopped reply again. */
export class RetryReplyDto {
  @IsOptional()
  @IsTimeZone()
  timeZone?: string;
}
