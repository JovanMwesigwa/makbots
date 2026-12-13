import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { callbackUrl } from '../callback-url.js';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;

/** The headers every GitHub REST call sends. */
export const GITHUB_HEADERS = {
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'user-agent': 'makbots',
} as const;

export interface GitHubTokens {
  accessToken: string;
  /** With the app's "expire user authorization tokens" on (the default): renews the access token for 6 months. */
  refreshToken?: string;
  /** When the access token runs out (8 hours); none if it doesn't expire. */
  expiresAt?: Date;
}

/** GitHub refused the refresh token (revoked, expired, app uninstalled): connect again. */
export class GitHubGrantRevokedError extends Error {}

/**
 * Signing in through the makbots GitHub App
 * (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app):
 * a user access token acts as the user, but only on the repositories the
 * app is installed on, with the app's permissions (read-only). Configured
 * by GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and GITHUB_APP_SLUG; without
 * them connecting answers 503 and nothing else changes.
 */
@Injectable()
export class GitHubOAuth {
  get configured(): boolean {
    return githubConfigured();
  }

  /** Where GitHub sends the user back after signing in: the web app, which passes it to this API (see callbackUrl). */
  get redirectUri(): string {
    return callbackUrl('github', process.env.GITHUB_REDIRECT_URI);
  }

  /** GitHub's sign-in page for the app (no scopes: a GitHub App's permissions are set on the app). */
  authorizeUrl(state: string): string {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', this.client().id);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  /**
   * Where the user picks which repositories (and accounts) the app may
   * see. GitHub hands `state` on to the app's Setup URL afterwards.
   */
  installUrl(state?: string): string {
    const url = new URL(
      `https://github.com/apps/${this.slug()}/installations/new`,
    );
    if (state) url.searchParams.set('state', state);
    return url.toString();
  }

  exchange(code: string): Promise<GitHubTokens> {
    return this.token({ code, redirect_uri: this.redirectUri });
  }

  refresh(refreshToken: string): Promise<GitHubTokens> {
    return this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** The signed-in account's login ("octocat"), to show whom it's connected as. */
  async login(accessToken: string): Promise<string> {
    const res = await fetch(`${GITHUB_API}/user`, {
      headers: { ...GITHUB_HEADERS, authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as { login?: string };
    if (!res.ok || !body.login)
      throw new Error(`GitHub didn't say who signed in (${res.status})`);
    return body.login;
  }

  /** How many installations of the app the user can see (0: no repositories chosen yet). */
  async installations(accessToken: string): Promise<number> {
    const res = await fetch(`${GITHUB_API}/user/installations?per_page=1`, {
      headers: { ...GITHUB_HEADERS, authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      total_count?: number;
    };
    return res.ok ? (body.total_count ?? 0) : 0;
  }

  /** Best effort: the connection is removed here whatever GitHub says. */
  async revoke(accessToken: string): Promise<void> {
    const { id, secret } = this.client();
    await fetch(`${GITHUB_API}/applications/${id}/token`, {
      method: 'DELETE',
      headers: {
        ...GITHUB_HEADERS,
        authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ access_token: accessToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => undefined);
  }

  private async token(params: Record<string, string>): Promise<GitHubTokens> {
    const { id, secret } = this.client();
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        ...params,
        client_id: id,
        client_secret: secret,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // GitHub answers 200 with an `error` for a bad code or refresh token.
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (body.error === 'bad_refresh_token') throw new GitHubGrantRevokedError();
    if (!res.ok || !body.access_token) {
      throw new Error(
        `GitHub token request failed (${res.status}${body.error ? `: ${body.error}` : ''})`,
      );
    }
    return {
      accessToken: body.access_token,
      ...(body.refresh_token && { refreshToken: body.refresh_token }),
      ...(body.expires_in && {
        expiresAt: new Date(Date.now() + (body.expires_in - 60) * 1000),
      }),
    };
  }

  private client() {
    const id = process.env.GITHUB_CLIENT_ID;
    const secret = process.env.GITHUB_CLIENT_SECRET;
    if (!id || !secret || !process.env.GITHUB_APP_SLUG)
      throw new ServiceUnavailableException(
        "GitHub isn't set up on this server yet.",
      );
    return { id, secret };
  }

  private slug() {
    this.client();
    return process.env.GITHUB_APP_SLUG!;
  }
}

/** Is the GitHub App set up on this server? (Agents aren't offered to connect it otherwise.) */
export function githubConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_CLIENT_ID &&
    process.env.GITHUB_CLIENT_SECRET &&
    process.env.GITHUB_APP_SLUG,
  );
}
