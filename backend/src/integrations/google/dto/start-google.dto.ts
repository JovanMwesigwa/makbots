import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { APP_PATH } from '../../connections/oauth-state.js';
import { GOOGLE_INTEGRATION_KEYS } from '../../connections/connections.service.js';

/**
 * POST /integrations/google/start — which app is being connected
 * ("google_calendar", "gmail"): its scopes are asked for. Calendar when none
 * is given. `returnTo`: the page to come back to (a path in the app, e.g.
 * the chat that asked); the Apps page when none is given.
 */
export class StartGoogleDto {
  @IsOptional()
  @IsIn(GOOGLE_INTEGRATION_KEYS)
  integration?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Matches(APP_PATH, { message: 'returnTo must be a path in the app' })
  returnTo?: string;
}
