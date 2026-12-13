import { IsString, Length, Matches } from 'class-validator';

/** Base64url, no padding. */
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The browser handing its signed-in account to the desktop app. */
export class DesktopHandoffDto {
  /** SHA-256 (base64url) of a secret the desktop app keeps. */
  @IsString()
  @Length(43, 43)
  @Matches(BASE64URL)
  challenge: string;
}

/** The desktop app redeeming a browser sign-in. */
export class DesktopSignInDto {
  @IsString()
  @Length(43, 43)
  @Matches(BASE64URL)
  code: string;

  /** The secret whose SHA-256 was the hand-off's `challenge`. */
  @IsString()
  @Length(43, 128)
  @Matches(BASE64URL)
  verifier: string;
}
