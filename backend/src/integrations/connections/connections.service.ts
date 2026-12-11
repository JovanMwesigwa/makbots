import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  GitHubGrantRevokedError,
  GitHubOAuth,
  githubConfigured,
} from '../github/github-oauth.js';
import {
  GoogleGrantRevokedError,
  GoogleOAuth,
} from '../google/google-oauth.js';
import { isConnected } from '../integration.js';
import {
  LinearGrantRevokedError,
  LinearOAuth,
  linearConfigured,
} from '../linear/linear-oauth.js';
import { networksText } from '../altana/altana-settings.js';
import { INTEGRATIONS, integrationNamed } from '../registry.js';
import { signState, verifyState } from './oauth-state.js';

export const PROVIDERS = [
  'google',
  'github',
  'privy',
  'altana',
  'linear',
  'slack',
] as const;
export type Provider = (typeof PROVIDERS)[number];

const PROVIDER_NAMES: Record<Provider, string> = {
  google: 'Google',
  github: 'GitHub',
  privy: 'The Privy wallet',
  altana: 'The Altana wallet',
  linear: 'Linear',
  slack: 'Slack',
};

/** Providers whose access token, stored without an expiry, never runs out. */
const LASTING_TOKENS = new Set<string>(['github', 'linear', 'slack']);

/** Is connecting this provider set up on this server (its app's keys)? Agents aren't offered what can't be connected. */
export function providerConfigured(provider: string): boolean {
  if (provider === 'google')
    return Boolean(
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
    );
  if (provider === 'github') return githubConfigured();
  if (provider === 'linear') return linearConfigured();
  // Users bring their own Slack app's keys: nothing to set up here.
  if (provider === 'slack') return true;
  // Users bring their own Privy app's keys: nothing to set up here.
  if (provider === 'privy') return true;
  // Nothing to set up: the wallet is the user's passkey, on Altana's public relay.
  if (provider === 'altana') return true;
  return false;
}

/** The integrations a Google connection serves (google_calendar, gmail…). */
export const GOOGLE_INTEGRATION_KEYS = INTEGRATIONS.filter(
  (i) => i.provider === 'google',
).map((i) => i.key);

/** What the app shows about a connection (never the tokens). */
export interface ConnectionInfo {
  provider: Provider;
  accountEmail: string;
  scopes: string[];
  connectedAt: Date;
  /** GitHub: where the user picks which repositories the app may see. */
  manageUrl?: string;
  /** The wallet: the network it's on, e.g. "Base Sepolia (test network)". */
  network?: string;
}

/** The user hasn't connected the account a tool needs (or it was revoked). */
export class NotConnectedError extends Error {
  constructor(readonly provider: Provider) {
    super(
      `${PROVIDER_NAMES[provider]} isn't connected for this user. They can connect it on the Apps page.`,
    );
  }
}

/**
 * Users' accounts at outside services, and access tokens for agents' tools:
 * connect (Google's consent screen and back), refresh as tokens run out,
 * disconnect (revoked at Google too).
 */
@Injectable()
export class ConnectionsService {
  private readonly logger = new Logger(ConnectionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    private readonly google: GoogleOAuth,
    private readonly github: GitHubOAuth,
    private readonly linear: LinearOAuth,
  ) {}

  async list(userId: string): Promise<ConnectionInfo[]> {
    const rows = await this.prisma.connection.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      provider: row.provider as Provider,
      accountEmail: row.accountEmail,
      scopes: row.scopes,
      connectedAt: row.createdAt,
      ...(row.provider === 'github' &&
        this.github.configured && { manageUrl: this.github.installUrl() }),
      ...(row.provider === 'altana' && { network: networksText(row.settings) }),
    }));
  }

  /**
   * Google's consent screen for this user, asking for what one integration
   * needs (Calendar's events, Gmail's sending). What was granted before is
   * kept, so connecting Gmail doesn't undo Calendar.
   */
  startGoogle(userId: string, key: string, returnTo?: string): { url: string } {
    const integration = integrationNamed(key);
    if (!integration || integration.provider !== 'google')
      throw new BadRequestException("That app isn't connected through Google.");
    const state = signState(
      { userId, provider: 'google', integration: key, returnTo },
      this.stateSecret(),
    );
    return { url: this.google.authorizeUrl(state, integration.scopes) };
  }

  /**
   * Back from Google: stores the account for the user who started, with
   * everything it has now granted. The integration asked for must be among
   * it (the user can untick it on Google's screen).
   */
  async finishGoogle(
    code: string,
    state: string,
  ): Promise<ConnectionInfo & { integration: string }> {
    const started = verifyState(state, this.stateSecret());
    if (!started || started.provider !== 'google')
      throw new BadRequestException('That sign-in link expired. Try again.');
    const integration = integrationNamed(
      started.integration ?? 'google_calendar',
    );
    if (!integration)
      throw new BadRequestException('That sign-in link expired. Try again.');
    const tokens = await this.google.exchange(code);
    if (!tokens.refreshToken)
      throw new BadRequestException("Google didn't grant offline access.");
    if (!isConnected(integration, tokens.scopes))
      throw new BadRequestException(
        `${integration.name} access wasn't granted: tick its box on the Google screen.`,
      );
    const data = {
      accountEmail: tokens.email ?? 'Google account',
      scopes: tokens.scopes,
      encryptedRefreshToken: this.secrets.encrypt(tokens.refreshToken),
      encryptedAccessToken: this.secrets.encrypt(tokens.accessToken),
      accessTokenExpiresAt: tokens.expiresAt,
    };
    const row = await this.prisma.connection.upsert({
      where: {
        userId_provider: { userId: started.userId, provider: 'google' },
      },
      create: { userId: started.userId, provider: 'google', ...data },
      update: data,
    });
    return {
      provider: 'google',
      accountEmail: row.accountEmail,
      scopes: row.scopes,
      connectedAt: row.createdAt,
      integration: integration.key,
    };
  }

  /** GitHub's sign-in page for the makbots GitHub App. */
  startGitHub(userId: string, returnTo?: string): { url: string } {
    const state = signState(
      { userId, provider: 'github', integration: 'github', returnTo },
      this.stateSecret(),
    );
    return { url: this.github.authorizeUrl(state) };
  }

  /**
   * GitHub's page to choose which repositories makbots may see, coming back
   * to `returnTo` (the chat that asked) once they've chosen.
   */
  chooseGitHubRepos(userId: string, returnTo?: string): { url: string } {
    const state = signState(
      { userId, provider: 'github', integration: 'github', returnTo },
      this.stateSecret(),
    );
    return { url: this.github.installUrl(state) };
  }

  /**
   * Back from GitHub: stores the account for the user who started. If the
   * app isn't installed on any of their repositories yet, `installUrl` is
   * where they choose some (the token sees nothing private until then).
   */
  async finishGitHub(
    code: string,
    state: string,
  ): Promise<{ integration: string; installUrl?: string }> {
    const started = verifyState(state, this.stateSecret());
    if (!started || started.provider !== 'github')
      throw new BadRequestException('That sign-in link expired. Try again.');
    const tokens = await this.github.exchange(code);
    const login = await this.github.login(tokens.accessToken);
    const data = {
      accountEmail: `@${login}`,
      scopes: [],
      // Tokens that don't expire (the app's expiry turned off) have no
      // refresh token: the access token is kept in its place.
      encryptedRefreshToken: this.secrets.encrypt(
        tokens.refreshToken ?? tokens.accessToken,
      ),
      encryptedAccessToken: this.secrets.encrypt(tokens.accessToken),
      accessTokenExpiresAt: tokens.expiresAt ?? null,
    };
    await this.prisma.connection.upsert({
      where: {
        userId_provider: { userId: started.userId, provider: 'github' },
      },
      create: { userId: started.userId, provider: 'github', ...data },
      update: data,
    });
    const installed = await this.github.installations(tokens.accessToken);
    return {
      integration: 'github',
      ...(installed === 0 && {
        // Back to where they started once they've chosen.
        installUrl: this.github.installUrl(
          signState(
            {
              userId: started.userId,
              provider: 'github',
              integration: 'github',
              returnTo: started.returnTo,
            },
            this.stateSecret(),
          ),
        ),
      }),
    };
  }

  /** Linear's sign-in page, for the makbots app there. */
  startLinear(userId: string, returnTo?: string): { url: string } {
    const state = signState(
      { userId, provider: 'linear', integration: 'linear', returnTo },
      this.stateSecret(),
    );
    return { url: this.linear.authorizeUrl(state) };
  }

  /** Back from Linear: stores the account for the user who started. */
  async finishLinear(code: string, state: string): Promise<string> {
    const started = verifyState(state, this.stateSecret());
    if (!started || started.provider !== 'linear')
      throw new BadRequestException('That sign-in link expired. Try again.');
    const tokens = await this.linear.exchange(code);
    const who = await this.linear.viewer(tokens.accessToken);
    const data = {
      accountEmail: who.email,
      scopes: tokens.scopes,
      // Older Linear apps' tokens last 10 years and have no refresh token.
      encryptedRefreshToken: tokens.refreshToken
        ? this.secrets.encrypt(tokens.refreshToken)
        : null,
      encryptedAccessToken: this.secrets.encrypt(tokens.accessToken),
      accessTokenExpiresAt: tokens.expiresAt ?? null,
      settings: { workspace: who.org },
    };
    await this.prisma.connection.upsert({
      where: {
        userId_provider: { userId: started.userId, provider: 'linear' },
      },
      create: { userId: started.userId, provider: 'linear', ...data },
      update: data,
    });
    return 'linear';
  }

  /** Where the user who started connecting asked to come back to, if the state is good. */
  returnToOf(state: string | undefined): string | undefined {
    return state ? verifyState(state, this.stateSecret())?.returnTo : undefined;
  }

  /** Removes the connection here and revokes it at the provider. */
  async disconnect(userId: string, provider: Provider): Promise<void> {
    const row = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider } },
    });
    if (!row) return;
    await this.prisma.connection.delete({ where: { id: row.id } });
    // The wallet stays at Privy with what's in it: connecting again brings it back.
    // A wallet has nothing to revoke at a provider (Altana: its agents' keys go with the row).
    if (provider === 'privy' || provider === 'altana') return;
    const access = row.encryptedAccessToken
      ? this.secrets.decrypt(row.encryptedAccessToken)
      : null;
    if (provider === 'slack') {
      // Their own Slack app stays theirs: makbots only forgets its keys, and
      // talking to an agent in Slack goes with them.
      await this.prisma.slackChat.deleteMany({ where: { userId } });
      return;
    }
    if (provider === 'linear') {
      if (access) await this.linear.revoke(access);
      return;
    }
    if (!row.encryptedRefreshToken) return;
    if (provider === 'github') {
      if (row.encryptedAccessToken)
        await this.github.revoke(
          this.secrets.decrypt(row.encryptedAccessToken),
        );
      return;
    }
    await this.google.revoke(this.secrets.decrypt(row.encryptedRefreshToken));
  }

  /**
   * A usable access token for the user's account, refreshed when it's run
   * out. A refresh Google refuses (access revoked) removes the connection.
   */
  async accessToken(userId: string, provider: Provider): Promise<string> {
    // One refresh at a time per account: an agent's calls run in parallel,
    // and GitHub's refresh tokens work once (a second refresh with the same
    // one is refused, which would look like access was revoked).
    const key = `${userId}:${provider}`;
    const inFlight = this.refreshing.get(key);
    if (inFlight) return inFlight;
    const token = this.freshToken(userId, provider).finally(() =>
      this.refreshing.delete(key),
    );
    this.refreshing.set(key, token);
    return token;
  }

  private readonly refreshing = new Map<string, Promise<string>>();

  private async freshToken(userId: string, provider: Provider) {
    const row = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider } },
    });
    if (!row) throw new NotConnectedError(provider);
    // Tokens that don't expire (GitHub's, the user's Slack bot token) have no expiry.
    const fresh =
      row.accessTokenExpiresAt === null
        ? LASTING_TOKENS.has(provider)
        : row.accessTokenExpiresAt > new Date();
    if (row.encryptedAccessToken && fresh) {
      return this.secrets.decrypt(row.encryptedAccessToken);
    }
    if (!row.encryptedRefreshToken) throw new NotConnectedError(provider);
    try {
      const refreshToken = this.secrets.decrypt(row.encryptedRefreshToken);
      const tokens =
        provider === 'github'
          ? await this.github.refresh(refreshToken)
          : provider === 'linear'
            ? await this.linear.refresh(refreshToken)
            : await this.google.refresh(refreshToken);
      await this.prisma.connection.update({
        where: { id: row.id },
        data: {
          encryptedAccessToken: this.secrets.encrypt(tokens.accessToken),
          accessTokenExpiresAt: tokens.expiresAt ?? null,
          // Google may rotate it; GitHub always does.
          ...(tokens.refreshToken && {
            encryptedRefreshToken: this.secrets.encrypt(tokens.refreshToken),
          }),
        },
      });
      return tokens.accessToken;
    } catch (error) {
      if (
        error instanceof GoogleGrantRevokedError ||
        error instanceof GitHubGrantRevokedError ||
        error instanceof LinearGrantRevokedError
      ) {
        this.logger.warn(
          `${PROVIDER_NAMES[provider]} access was revoked for user ${userId}`,
        );
        await this.prisma.connection.deleteMany({ where: { id: row.id } });
        throw new NotConnectedError(provider);
      }
      throw error;
    }
  }

  private stateSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET is not set');
    return secret;
  }
}
