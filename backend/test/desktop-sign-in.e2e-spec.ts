import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// The desktop app signing in through the browser: the browser, signed in,
// asks for a one-time code; the app redeems it with its secret.
describe('Desktop sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('hands the browser’s account to the desktop app, once, with its secret', async () => {
    const address = `desktop-${randomUUID()}@test.local`;
    emails.push(address);
    const { body: browser } = await http()
      .post('/auth/register')
      .send({ email: address, password: 'a long password' })
      .expect(201);

    const secret = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(secret).digest('base64url');
    const handoff = () =>
      http()
        .post('/auth/desktop/handoff')
        .auth(browser.accessToken, { type: 'bearer' })
        .send({ challenge })
        .expect(200)
        .then((res) => res.body.code as string);
    const redeem = (code: string, verifier: string) =>
      http().post('/auth/desktop').send({ code, verifier });

    // Only a signed-in browser gets a code, for a well-formed challenge.
    await http().post('/auth/desktop/handoff').send({ challenge }).expect(401);
    await http()
      .post('/auth/desktop/handoff')
      .auth(browser.accessToken, { type: 'bearer' })
      .send({ challenge: 'short' })
      .expect(400);

    // A wrong secret is refused, and spends the code.
    const first = await handoff();
    await redeem(first, randomBytes(32).toString('base64url')).expect(401);
    await redeem(first, secret).expect(401);

    // The app, with its secret: signed in to the same account; once only.
    const second = await handoff();
    const signedIn = await redeem(second, secret).expect(200);
    expect(signedIn.body).toMatchObject({
      user: { email: address },
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
    });
    await redeem(second, secret).expect(401);

    // Not after two minutes.
    const third = await handoff();
    await prisma.desktopSignIn.updateMany({
      where: { user: { email: address } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await redeem(third, secret).expect(401);

    await redeem('x', secret).expect(400);
  });
});
