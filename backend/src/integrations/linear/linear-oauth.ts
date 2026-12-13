import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { callbackUrl } from '../callback-url.js';

const AUTHORIZE_URL = 'https://linear.app/oauth/authorize';
const TOKEN_URL = 'https://api.linear.app/oauth/token';
const REVOKE_URL = 'https://api.linear.app/oauth/revoke';
export const LINEAR_API = 'https://api.linear.app/graphql';
const TIMEOUT_MS = 10_000;

/** Reading, and creating and changing issues and comments. */
export const LINEAR_SCOPES = ['read', 'write'] as const;

export interface LinearTokens {
  accessToken: string;
  /** Apps made since Oct 2025 get one: access tokens run out after a day. */
  refreshToken?: string;
  expiresAt?: Date;
  scopes: string[];
}

/** Linear refused the refresh token (revoked, app removed): connect again. */
export class LinearGrantRevokedError extends Error {}

/**
 * Signing in through the makbots Linear app
 * (https://linear.app/developers/oauth-2-0-authentication): a token that
 * acts as the user in their workspace. Configured by LINEAR_CLIENT_ID and
 * LINEAR_CLIENT_SECRET; without them connecting answers 503.
 */
@Injectable()
export class LinearOAuth {
  get configured(): boolean {
    return linearConfigured();
  }

  /** Where Linear sends the user back: the web app, which passes it to this API (see callbackUrl). */
  get redirectUri(): string {
    return callbackUrl('linear', process.env.LINEAR_REDIRECT_URI);
  }

  authorizeUrl(state: string): string {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', this.client().id);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', LINEAR_SCOPES.join(','));
    url.searchParams.set('state', state);
    // Lets them pick the workspace again when reconnecting.
    url.searchParams.set('prompt', 'consent');
    return url.toString();
  }

  exchange(code: string): Promise<LinearTokens> {
    return this.token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
    });
  }

  refresh(refreshToken: string): Promise<LinearTokens> {
    return this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** Who signed in, and their workspace, to show what it's connected as. */
  async viewer(accessToken: string): Promise<{ email: string; org: string }> {
    const res = await fetch(LINEAR_API, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: '{ viewer { name email } organization { name } }',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      data?: {
        viewer?: { name?: string; email?: string };
        organization?: { name?: string };
      };
    };
    const viewer = body.data?.viewer;
    if (!res.ok || !viewer)
      throw new Error(`Linear didn't say who signed in (${res.status})`);
    return {
      email: viewer.email ?? viewer.name ?? 'Linear account',
      org: body.data?.organization?.name ?? 'Linear',
    };
  }

  /** Best effort: the connection is removed here whatever Linear says. */
  async revoke(accessToken: string): Promise<void> {
    await fetch(REVOKE_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => undefined);
  }

  private async token(params: Record<string, string>): Promise<LinearTokens> {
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
      scope?: string | string[];
      error?: string;
    };
    if (params.grant_type === 'refresh_token' && body.error === 'invalid_grant')
      throw new LinearGrantRevokedError();
    if (!res.ok || !body.access_token)
      throw new Error(
        `Linear token request failed (${res.status}${body.error ? `: ${body.error}` : ''})`,
      );
    const scopes = Array.isArray(body.scope)
      ? body.scope
      : (body.scope ?? '').split(/[\s,]+/).filter(Boolean);
    return {
      accessToken: body.access_token,
      scopes,
      ...(body.refresh_token && { refreshToken: body.refresh_token }),
      ...(body.expires_in && {
        expiresAt: new Date(Date.now() + (body.expires_in - 60) * 1000),
      }),
    };
  }

  private client() {
    const id = process.env.LINEAR_CLIENT_ID;
    const secret = process.env.LINEAR_CLIENT_SECRET;
    if (!id || !secret)
      throw new ServiceUnavailableException(
        "Linear isn't set up on this server yet.",
      );
    return { id, secret };
  }
}

/** Is the Linear app set up on this server? */
export function linearConfigured(): boolean {
  return Boolean(
    process.env.LINEAR_CLIENT_ID && process.env.LINEAR_CLIENT_SECRET,
  );
}
