import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { callbackUrl } from '../callback-url.js';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TIMEOUT_MS = 10_000;

/**
 * Asked for every time: the user's email, to show whom it's connected as.
 * Each integration adds its own scopes (Calendar's events, Gmail's sending),
 * asked for when it's connected; Google keeps the ones granted before
 * (include_granted_scopes), so one Google connection serves them all.
 */
export const GOOGLE_BASE_SCOPES = ['openid', 'email'];

export interface GoogleTokens {
  accessToken: string;
  /** Only on the first exchange (and with prompt=consent). */
  refreshToken?: string;
  expiresAt: Date;
  scopes: string[];
  /** From the ID token, on the first exchange. */
  email?: string;
}

/** Google said the refresh token is no good (revoked, expired): connect again. */
export class GoogleGrantRevokedError extends Error {}

/**
 * Google's OAuth 2.0 for a web server app
 * (https://developers.google.com/identity/protocols/oauth2/web-server):
 * the consent URL, the code exchange, refreshes and revocation. Configured by
 * GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI; without
 * them connecting answers 503 and nothing else changes.
 */
@Injectable()
export class GoogleOAuth {
  get configured(): boolean {
    return Boolean(
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
    );
  }

  /** Where Google sends the user back: the web app, which passes it to this API (see callbackUrl). */
  get redirectUri(): string {
    return callbackUrl('google', process.env.GOOGLE_REDIRECT_URI);
  }

  /** The consent screen for these scopes, asking for a refresh token (offline) every time, so a reconnect gets a fresh one. */
  authorizeUrl(state: string, scopes: readonly string[]): string {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', this.client().id);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set(
      'scope',
      [...new Set([...GOOGLE_BASE_SCOPES, ...scopes])].join(' '),
    );
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('state', state);
    return url.toString();
  }

  exchange(code: string): Promise<GoogleTokens> {
    return this.token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
    });
  }

  refresh(refreshToken: string): Promise<GoogleTokens> {
    return this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** Best effort: the connection is removed here whatever Google says. */
  async revoke(token: string): Promise<void> {
    await fetch(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => undefined);
  }

  private async token(params: Record<string, string>): Promise<GoogleTokens> {
    const { id, secret } = this.client();
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ...params,
        client_id: id,
        client_secret: secret,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      id_token?: string;
      error?: string;
    };
    if (body.error === 'invalid_grant') throw new GoogleGrantRevokedError();
    if (!res.ok || !body.access_token) {
      throw new Error(
        `Google token request failed (${res.status}${body.error ? `: ${body.error}` : ''})`,
      );
    }
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      // A minute early, so a token isn't used as it runs out.
      expiresAt: new Date(Date.now() + ((body.expires_in ?? 3600) - 60) * 1000),
      scopes: body.scope?.split(' ').filter(Boolean) ?? [],
      email: body.id_token ? emailOf(body.id_token) : undefined,
    };
  }

  private client() {
    const id = process.env.GOOGLE_CLIENT_ID;
    const secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!id || !secret) {
      throw new ServiceUnavailableException(
        "Google isn't set up on this server (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET).",
      );
    }
    return { id, secret };
  }
}

/**
 * The email in Google's ID token. Read without checking the signature: it
 * came straight from Google's token endpoint over TLS, which Google's docs
 * allow (https://developers.google.com/identity/openid-connect/openid-connect#obtainuserinfo).
 */
function emailOf(idToken: string): string | undefined {
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { email?: unknown };
    return typeof payload.email === 'string' ? payload.email : undefined;
  } catch {
    return undefined;
  }
}
