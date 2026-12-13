import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const TIMEOUT_MS = 10_000;
/** Leeway for the ID token's expiry. */
const SKEW_S = 60;

/** Who signed in, as Google vouches for it. */
export interface GoogleIdentity {
  /** Google's stable account id (`sub`). Accounts are linked by it, not by email. */
  subject: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

/**
 * "Sign in with Google" (OpenID Connect, authorization code with PKCE). The
 * web app runs the browser side: it makes `state` and the PKCE verifier,
 * keeps them in an HttpOnly cookie, sends the user to `authorizeUrl`, and on
 * its callback route checks `state` and hands the code and verifier here.
 * The code is exchanged server to server, so the client secret stays here.
 *
 * Uses the Google OAuth client the integrations use (GOOGLE_CLIENT_ID,
 * GOOGLE_CLIENT_SECRET); the web app's callback,
 * `${APP_URL}/api/auth/google/callback`, must be one of its redirect URIs.
 */
@Injectable()
export class GoogleSignIn {
  /** The web app's callback route: Google sends the user back there. */
  get redirectUri(): string {
    const app = (process.env.APP_URL ?? 'http://localhost:3001').replace(
      /\/+$/,
      '',
    );
    return `${app}/api/auth/google/callback`;
  }

  authorizeUrl(state: string, codeChallenge: string): string {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', this.client().id);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    // Lets someone signed in to several Google accounts pick one.
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
  }

  /**
   * Exchanges the code for an ID token and reads who it is. The token comes
   * straight from Google's token endpoint over TLS, so its signature needn't
   * be checked (https://developers.google.com/identity/openid-connect/openid-connect#obtainuserinfo);
   * its issuer, audience and expiry still are.
   */
  async identity(code: string, codeVerifier: string): Promise<GoogleIdentity> {
    const { id, secret } = this.client();
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: codeVerifier,
        redirect_uri: this.redirectUri,
        client_id: id,
        client_secret: secret,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      id_token?: unknown;
      error?: unknown;
    };
    if (!res.ok || typeof body.id_token !== 'string') {
      // A used, expired or forged code: start again.
      if (body.error === 'invalid_grant') throw this.failed();
      throw new Error(
        `Google token request failed (${res.status}${typeof body.error === 'string' ? `: ${body.error}` : ''})`,
      );
    }

    const claims = payloadOf(body.id_token);
    const now = Math.floor(Date.now() / 1000);
    if (
      !claims ||
      !ISSUERS.includes(String(claims.iss)) ||
      claims.aud !== id ||
      typeof claims.exp !== 'number' ||
      claims.exp + SKEW_S < now ||
      typeof claims.sub !== 'string' ||
      !claims.sub ||
      typeof claims.email !== 'string'
    ) {
      throw this.failed();
    }
    return {
      subject: claims.sub,
      email: claims.email.trim().toLowerCase(),
      emailVerified: claims.email_verified === true,
      name:
        typeof claims.name === 'string' && claims.name.trim()
          ? claims.name.trim().slice(0, 100)
          : undefined,
    };
  }

  private failed() {
    return new UnauthorizedException(
      "Google sign-in didn't go through. Try again.",
    );
  }

  private client() {
    const id = process.env.GOOGLE_CLIENT_ID;
    const secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!id || !secret) {
      throw new ServiceUnavailableException(
        "Sign in with Google isn't available right now.",
      );
    }
    return { id, secret };
  }
}

function payloadOf(jwt: string): Record<string, unknown> | null {
  try {
    const payload: unknown = JSON.parse(
      Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'),
    );
    return payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
