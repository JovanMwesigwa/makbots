import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { Onboarding } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Every user field except the password hash: what leaves this service. */
export const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  emailVerifiedAt: true,
  onboarding: true,
  pinnedChats: true,
  chatOrder: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{
  select: typeof publicUserSelect;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The only place that reads or writes password hashes. */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<PublicUser | null> {
    if (!UUID.test(id)) return Promise.resolve(null);
    return this.prisma.user.findUnique({
      where: { id },
      select: publicUserSelect,
    });
  }

  async findCredentialsByEmail(email: string) {
    const row = await this.prisma.user.findUnique({
      where: { email },
      select: { ...publicUserSelect, passwordHash: true },
    });
    return row && this.splitHash(row);
  }

  async findCredentialsById(id: string) {
    const row = await this.prisma.user.findUnique({
      where: { id },
      select: { ...publicUserSelect, passwordHash: true },
    });
    return row && this.splitHash(row);
  }

  async create(data: {
    email: string;
    passwordHash: string;
    name?: string;
    onboarding?: Onboarding;
  }): Promise<PublicUser> {
    try {
      return await this.prisma.user.create({ data, select: publicUserSelect });
    } catch (error) {
      throw this.mapUniqueEmail(error);
    }
  }

  async update(
    id: string,
    data: {
      email?: string;
      name?: string | null;
      onboarding?: Onboarding | null;
      pinnedChats?: string[];
      chatOrder?: string[];
    },
  ): Promise<PublicUser> {
    try {
      return await this.prisma.user.update({
        where: { id },
        // A new address hasn't been verified yet.
        data: data.email ? { ...data, emailVerifiedAt: null } : data,
        select: publicUserSelect,
      });
    } catch (error) {
      throw this.mapUniqueEmail(error);
    }
  }

  /** Whether the user can sign in with a password (Google-only accounts can't, until they set one). */
  async hasPassword(id: string): Promise<boolean> {
    const row = await this.prisma.user.findUnique({
      where: { id },
      select: { passwordHash: true },
    });
    return Boolean(row?.passwordHash);
  }

  findByGoogleId(googleId: string): Promise<PublicUser | null> {
    return this.prisma.user.findUnique({
      where: { googleId },
      select: publicUserSelect,
    });
  }

  /** A new account that signs in with Google: no password, its email verified by Google. */
  async createWithGoogle(data: {
    email: string;
    googleId: string;
    name?: string;
    onboarding?: Onboarding;
  }): Promise<PublicUser> {
    try {
      return await this.prisma.user.create({
        data: { ...data, emailVerifiedAt: new Date() },
        select: publicUserSelect,
      });
    } catch (error) {
      throw this.mapUniqueEmail(error);
    }
  }

  /**
   * Links a Google account to an existing user whose email Google verified.
   * If the user hadn't proven that email to us, their password goes: it may
   * have been set by someone who registered the address before its owner
   * (account pre-hijacking). The owner now signs in with Google, and can set
   * a new password in Settings.
   */
  async linkGoogle(
    id: string,
    googleId: string,
  ): Promise<{ user: PublicUser; passwordRemoved: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({
        where: { id },
        select: { emailVerifiedAt: true, passwordHash: true, googleId: true },
      });
      if (before.googleId && before.googleId !== googleId) {
        throw new ConflictException(
          'This email is already linked to a different Google account.',
        );
      }
      const passwordRemoved = !before.emailVerifiedAt && !!before.passwordHash;
      const user = await tx.user.update({
        where: { id },
        data: {
          googleId,
          emailVerifiedAt: before.emailVerifiedAt ?? new Date(),
          ...(passwordRemoved ? { passwordHash: null } : {}),
        },
        select: publicUserSelect,
      });
      return { user, passwordRemoved };
    });
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
  }

  private splitHash<T extends { passwordHash: string | null }>({
    passwordHash,
    ...user
  }: T) {
    return { user, passwordHash: passwordHash ?? undefined };
  }

  private mapUniqueEmail(error: unknown): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException('Email is already registered');
    }
    return error;
  }
}
