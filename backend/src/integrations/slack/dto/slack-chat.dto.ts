import {
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../../common/transforms/normalize.js';

/** PUT /organisations/:organisationId/slack — the user's own Slack app, by its keys. */
export class ConnectSlackDto {
  /** The agent that answers. */
  @IsUUID()
  agentId: string;

  /** The app's "Bot User OAuth Token" (xoxb-…). */
  @Trim()
  @IsString()
  @Matches(/^xoxb-[A-Za-z0-9-]{20,250}$/, {
    message:
      'That doesn\'t look like a bot key. It starts with xoxb- ("Bot User OAuth Token").',
  })
  botToken: string;

  /** An "App-Level Token" with connections:write (xapp-…), for Socket Mode. */
  @Trim()
  @IsString()
  @Matches(/^xapp-[A-Za-z0-9-]{20,250}$/, {
    message:
      'That doesn\'t look like a connection key. It starts with xapp- ("App-Level Token").',
  })
  appToken: string;

  /** The user's IANA time zone (their browser's). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  timeZone: string;
}

/** PATCH /organisations/:organisationId/slack — another agent answers. */
export class SetSlackAgentDto {
  @IsUUID()
  agentId: string;
}
