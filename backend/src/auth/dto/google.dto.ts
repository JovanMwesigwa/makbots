import { IsString, Length, Matches } from 'class-validator';

/** PKCE and OAuth values: base64url, no padding. */
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export class GoogleStartDto {
  /** Random, from the web app, which keeps it in an HttpOnly cookie to check on the callback. */
  @IsString()
  @Length(32, 128)
  @Matches(BASE64URL)
  state: string;

  /** The PKCE challenge: SHA-256 of the verifier, base64url (43 characters). */
  @IsString()
  @Length(43, 43)
  @Matches(BASE64URL)
  codeChallenge: string;
}

export class GoogleSignInDto {
  /** The code Google sent back to the web app's callback. */
  @IsString()
  @Length(1, 2048)
  code: string;

  /** The PKCE verifier (RFC 7636: 43 to 128 characters). */
  @IsString()
  @Length(43, 128)
  @Matches(/^[A-Za-z0-9._~-]+$/)
  codeVerifier: string;
}
