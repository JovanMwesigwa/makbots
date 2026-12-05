import { authenticationStoreContract } from '@nestjs/authentication/testing';
import type { AuthenticationStorage } from '@nestjs/authentication';
import { PrismaRefreshTokenStore } from '../src/auth/prisma-refresh-token.store.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// The package's own contract suite, run against the real database.
describe('PrismaRefreshTokenStore', () => {
  const prisma = new PrismaService();
  const storage = {
    registerSource: () => undefined,
  } as unknown as AuthenticationStorage;

  afterAll(() => prisma.$disconnect());

  const cases = authenticationStoreContract(
    () => ({ refreshTokens: new PrismaRefreshTokenStore(prisma, storage) }),
    { contracts: ['refreshTokens'], concurrent: true },
  );
  for (const c of cases) it(c.name, () => c.run());
});
