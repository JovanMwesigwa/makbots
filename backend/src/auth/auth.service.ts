import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Onboarding, OrganisationRole } from '../generated/prisma/enums.js';
import { OrganisationsService } from '../organisations/organisations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import { GoogleSignIn } from './google-sign-in.js';

const INVALID_CREDENTIALS = 'Invalid email or password';
/** How long the desktop app has to pick up a sign-in finished in the browser. */
const DESKTOP_HANDOFF_MS = 2 * 60 * 1000;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

/** The organisation every new account starts with; it can be renamed in Settings. */
export const DEFAULT_ORGANISATION_NAME = 'Default';

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly organisations: OrganisationsService,
    private readonly google: GoogleSignIn,
  ) {}

  /** Creates the account and its default organisation. */
  async register({ email, password, name }: RegisterDto) {
    const passwordHash = await this.passwordHasher.hash(password);
    // A new account starts its setup: connecting its AI first.
    const user = await this.withOrganisation(
      await this.users.create({
        email,
        passwordHash,
        name,
        onboarding: Onboarding.CONNECT_AI,
      }),
    );
    return {
      user,
      ...(await this.tokens.issue(user.id, { method: 'password' })),
    };
  }

  /** Google's sign-in page for this login; `state` and the PKCE challenge come from the web app. */
  googleUrl(state: string, codeChallenge: string): { url: string } {
    return { url: this.google.authorizeUrl(state, codeChallenge) };
  }

  /**
   * Signs in with Google: the account already linked to this Google
   * account; else the account with its email, if Google verified it (linked
   * now); else a new account, set up like a registration.
   *
   * For the desktop app (`desktopChallenge`), the sign-in happens in the
   * browser, so there's no session to hand there: it answers a one-time
   * `handoff` code instead, which the app redeems (`redeemDesktop`).
   */
  async googleSignIn(
    code: string,
    codeVerifier: string,
    desktopChallenge?: string,
  ) {
    const google = await this.google.identity(code, codeVerifier);
    let user = await this.users.findByGoogleId(google.subject);
    if (!user) {
      if (!google.emailVerified) {
        throw new UnauthorizedException(
          "Your Google account's email isn't verified, so it can't sign in here.",
        );
      }
      const existing = await this.users.findCredentialsByEmail(google.email);
      if (existing) {
        const linked = await this.users.linkGoogle(
          existing.user.id,
          google.subject,
        );
        user = linked.user;
        // The removed password may be someone else's: end their sessions.
        if (linked.passwordRemoved) await this.tokens.revokeAll(user.id);
      } else {
        user = await this.withOrganisation(
          await this.users.createWithGoogle({
            email: google.email,
            googleId: google.subject,
            name: google.name,
            onboarding: Onboarding.CONNECT_AI,
          }),
        );
      }
    }
    if (desktopChallenge) {
      return { handoff: await this.desktopHandoff(user.id, desktopChallenge) };
    }
    return {
      user,
      ...(await this.tokens.issue(user.id, { method: 'google' })),
    };
  }

  /**
   * The desktop app finishing a browser sign-in: the code from the browser
   * and the verifier only the app has. Single use, within two minutes; a
   * wrong verifier spends the code too.
   */
  async redeemDesktop(code: string, verifier: string) {
    const found = await this.prisma.desktopSignIn
      .delete({ where: { codeHash: sha256(code) } })
      .catch(() => null);
    const expected = Buffer.from(found?.challenge ?? '');
    const given = Buffer.from(sha256(verifier));
    if (
      !found ||
      found.expiresAt.getTime() < Date.now() ||
      expected.length !== given.length ||
      !timingSafeEqual(expected, given)
    ) {
      throw new UnauthorizedException(
        "That sign-in didn't go through. Try again from the app.",
      );
    }
    const user = await this.users.findById(found.userId);
    if (!user) throw new UnauthorizedException('That account is gone.');
    return {
      user,
      ...(await this.tokens.issue(user.id, { method: 'google' })),
    };
  }

  /** A one-time code for the desktop app; old unclaimed ones are cleared. */
  private async desktopHandoff(
    userId: string,
    challenge: string,
  ): Promise<string> {
    const code = randomBytes(32).toString('base64url');
    await this.prisma.desktopSignIn.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    await this.prisma.desktopSignIn.create({
      data: {
        codeHash: sha256(code),
        challenge,
        userId,
        expiresAt: new Date(Date.now() + DESKTOP_HANDOFF_MS),
      },
    });
    return code;
  }

  /** The user and whether they have a password (Settings asks for it only then). */
  async me(user: PublicUser) {
    return { ...user, hasPassword: await this.users.hasPassword(user.id) };
  }

  async login({ email, password }: LoginDto) {
    const user = await this.verifyPassword(
      await this.users.findCredentialsByEmail(email),
      password,
    );
    if (!user) throw new UnauthorizedException(INVALID_CREDENTIALS);
    return {
      user,
      ...(await this.tokens.issue(user.id, { method: 'password' })),
    };
  }

  /** A new token pair; an unknown, expired or reused refresh token is a 401 (a reuse also revokes its whole family). */
  refresh(refreshToken: string) {
    return this.tokens.refresh(refreshToken);
  }

  /** Signs this device out. Same answer for unknown tokens (RFC 7009). */
  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
  }

  /**
   * Changes the password and signs every device out (their access tokens
   * run out within 15 min). An account without one (Google sign-in) sets its
   * first password without a current one.
   */
  async changePassword(
    user: PublicUser,
    { currentPassword, newPassword }: ChangePasswordDto,
  ) {
    if (await this.users.hasPassword(user.id)) {
      const verified = await this.verifyPassword(
        await this.users.findCredentialsById(user.id),
        currentPassword ?? '',
      );
      if (!verified)
        throw new UnauthorizedException('Current password is incorrect');
    }
    await this.users.updatePasswordHash(
      user.id,
      await this.passwordHasher.hash(newPassword),
    );
    await this.tokens.revokeAll(user.id);
  }

  /**
   * Deletes the account after re-checking the password. Organisations where
   * the user is the only member go with it; if they are the last admin of an
   * organisation that has other members, they must promote someone first.
   */
  async deleteAccount(user: PublicUser, password?: string): Promise<void> {
    // An account without a password (Google sign-in) isn't asked for one.
    if (await this.users.hasPassword(user.id)) {
      const verified = await this.verifyPassword(
        await this.users.findCredentialsById(user.id),
        password ?? '',
      );
      if (!verified) throw new UnauthorizedException('Password is incorrect');
    }

    await this.prisma.$transaction(async (tx) => {
      const adminOf = await tx.membership.findMany({
        where: { userId: user.id, role: OrganisationRole.ADMIN },
        select: {
          organisation: {
            select: {
              id: true,
              name: true,
              members: { select: { userId: true, role: true } },
            },
          },
        },
      });
      const blocking: string[] = [];
      const soleMemberOf: string[] = [];
      for (const { organisation } of adminOf) {
        const others = organisation.members.filter((m) => m.userId !== user.id);
        if (others.length === 0) soleMemberOf.push(organisation.id);
        else if (!others.some((m) => m.role === OrganisationRole.ADMIN))
          blocking.push(organisation.name);
      }
      if (blocking.length > 0) {
        throw new ConflictException(
          `Make another member an admin first in: ${blocking.join(', ')}`,
        );
      }
      await tx.organisation.deleteMany({ where: { id: { in: soleMemberOf } } });
      await tx.user.delete({ where: { id: user.id } });
    });
    await this.tokens.revokeAll(user.id);
  }

  /**
   * Gives a new account its default organisation (with the 4 default
   * agents), so it goes straight into the app. If that fails, the account is
   * removed again: no account without one.
   */
  private async withOrganisation(user: PublicUser): Promise<PublicUser> {
    try {
      await this.organisations.create(user, {
        name: DEFAULT_ORGANISATION_NAME,
      });
    } catch (error) {
      await this.prisma.user
        .delete({ where: { id: user.id } })
        .catch(() => undefined);
      throw error;
    }
    return user;
  }

  /**
   * The user, or null. Always runs the hash check (against a dummy hash when
   * there's no account), so timing doesn't reveal which emails are registered.
   */
  private async verifyPassword(
    found: { user: PublicUser; passwordHash?: string } | null,
    password: string,
  ): Promise<PublicUser | null> {
    const valid = await this.passwordHasher.verify(
      password,
      found?.passwordHash,
    );
    if (!valid || !found?.passwordHash) return null;
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(
        found.user.id,
        await this.passwordHasher.hash(password),
      );
    }
    return found.user;
  }
}
