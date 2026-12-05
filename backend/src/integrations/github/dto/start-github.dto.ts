import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { APP_PATH } from '../../connections/oauth-state.js';

/**
 * POST /integrations/github/start — `returnTo`: the page to come back to (a
 * path in the app, e.g. the chat that asked); the Apps page when none is given.
 */
export class StartGitHubDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Matches(APP_PATH, { message: 'returnTo must be a path in the app' })
  returnTo?: string;
}
