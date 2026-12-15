import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { Prisma, type RefreshToken } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Provider token: how long a spent refresh token may be spent again (ms). */
export const REFRESH_REUSE_GRACE = Symbol('REFRESH_REUSE_GRACE');
/**
 * The app's grace: a page load (or the desktop app opening) sends several
 * requests at once, and on serverless they reach different servers, which
 * each refresh the same token. Within this window that's the same client,
 * not a theft: each gets a valid successor in the same family.
 */
export const REUSE_GRACE_MS = 60_000;

/**
 * Keeps @nestjs/authentication's refresh tokens in Postgres, so sign-ins
 * survive restarts and work across instances. Checked by the package's
 * contract suite in `test/prisma-refresh-token.store.e2e-spec.ts` (with no
 * grace, as the package expects by default).
 *
 * With a grace (REFRESH_REUSE_GRACE), a token spent moments ago still
 * looks unspent: refreshing it again gives another successor instead of
 * revoking the family and signing the user out. After the grace, a reuse
 * is a theft again, as before.
 */
@Injectable()
export class PrismaRefreshTokenStore implements RefreshTokenStore {
  private readonly graceMs: number;

  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
    @Optional() @Inject(REFRESH_REUSE_GRACE) graceMs?: number,
  ) {
    this.graceMs = graceMs ?? 0;
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const row = await this.prisma.refreshToken.findUnique({ where: { id } });
    if (!row) return undefined;
    const record = toRecord(row);
    return this.inGrace(row.usedAt, new Date())
      ? { ...record, usedAt: undefined }
      : record;
  }

  /** Spent so recently that spending it again is the same client's requests racing. */
  private inGrace(usedAt: Date | null, now: Date): boolean {
    return (
      !!usedAt &&
      this.graceMs > 0 &&
      now.getTime() - usedAt.getTime() < this.graceMs
    );
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.prisma.refreshToken.create({
      data: {
        id: record.id,
        familyId: record.familyId,
        userId: record.userId,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
        familyExpiresAt: record.familyExpiresAt,
        usedAt: record.usedAt ?? null,
        claims:
          (record.claims as Prisma.InputJsonValue | undefined) ?? Prisma.DbNull,
      },
    });
    // Keep the tables bounded without a cron job: sweep on ~1% of writes.
    if (Math.random() < 0.01) await this.sweep(record.createdAt);
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    // One conditional write: of concurrent refreshes, exactly one wins…
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    if (count === 1 || this.graceMs <= 0) return count === 1;
    // …and, within the grace, the others go through too (the first
    // spend's time is kept, so the grace isn't extended).
    const row = await this.prisma.refreshToken.findUnique({
      where: { id },
      select: { usedAt: true },
    });
    return this.inGrace(row?.usedAt ?? null, at);
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.prisma.revokedRefreshTokenFamily.createMany({
      data: { familyId },
      skipDuplicates: true,
    });
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const row = await this.prisma.revokedRefreshTokenFamily.findUnique({
      where: { familyId },
      select: { familyId: true },
    });
    return row !== null;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO revoked_refresh_token_families (family_id)
      SELECT DISTINCT family_id FROM refresh_tokens WHERE user_id = ${userId}
      ON CONFLICT (family_id) DO NOTHING`;
  }

  /**
   * Drops families past their absolute expiry. A revocation is dropped once
   * its family has no tokens left: any token saved for it later would carry
   * the same, already-passed family expiry.
   */
  private async sweep(now: Date): Promise<void> {
    await this.prisma.refreshToken.deleteMany({
      where: { familyExpiresAt: { lte: now } },
    });
    await this.prisma.$executeRaw`
      DELETE FROM revoked_refresh_token_families r
      WHERE r.revoked_at < ${new Date(now.getTime() - DAY_MS)}
        AND NOT EXISTS (SELECT 1 FROM refresh_tokens t WHERE t.family_id = r.family_id)`;
  }
}

function toRecord(row: RefreshToken): RefreshTokenRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    userId: row.userId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    familyExpiresAt: row.familyExpiresAt,
    // Optional fields come back absent, never null.
    ...(row.usedAt ? { usedAt: row.usedAt } : {}),
    ...(row.claims !== null
      ? { claims: row.claims as Record<string, unknown> }
      : {}),
  };
}
