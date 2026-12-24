import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  chatKeepDays,
  CleanupService,
} from '../src/cleanup/cleanup.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// The periodic cleanup: chat older than chatKeepDays() goes, newer chat
// and the conversation stay, and sign-ins aren't touched.
describe('Cleanup (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cleanup: CleanupService;
  const email = `cleanup-${randomUUID()}@test.local`;
  const DAY_MS = 24 * 60 * 60_000;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    cleanup = app.get(CleanupService);
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email } } } },
    });
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  it('deletes old chat, and keeps the rest and every sign-in', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'password123' })
      .expect(201);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const agent = await prisma.agent.findFirstOrThrow({
      where: { organisation: { members: { some: { userId: user.id } } } },
    });
    const conversation = await prisma.conversation.create({
      data: {
        organisationId: agent.organisationId,
        agentId: agent.id,
        userId: user.id,
      },
    });
    const now = new Date();
    const at = (days: number) => new Date(now.getTime() - days * DAY_MS);
    const message = (days: number) =>
      prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: 'USER',
          parts: [{ type: 'text', text: `${days} days ago` }],
          createdAt: at(days),
        },
      });
    const keep = chatKeepDays();
    const old = await message(keep + 0.5);
    const recent = await message(keep - 0.5);

    const cleaned = await cleanup.run(now);
    expect(cleaned.messages).toBeGreaterThanOrEqual(1);

    const messages = await prisma.message.findMany({
      where: { conversationId: conversation.id },
      select: { id: true },
    });
    expect(messages.map((m) => m.id)).toEqual([recent.id]);
    expect(old.id).not.toBe(recent.id);
    await expect(
      prisma.conversation.findUnique({ where: { id: conversation.id } }),
    ).resolves.not.toBeNull();

    // Signed in before the run, still signed in after it.
    await expect(
      prisma.refreshToken.count({ where: { userId: user.id } }),
    ).resolves.toBeGreaterThan(0);
  });
});
