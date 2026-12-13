import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = 'c'.repeat(43);

/** An unsigned JWT: the backend reads it as it came from Google's token endpoint. */
const idToken = (claims: Record<string, unknown>) =>
  [{ alg: 'RS256' }, claims, 'sig']
    .map((part) =>
      Buffer.from(
        typeof part === 'string' ? part : JSON.stringify(part),
      ).toString('base64url'),
    )
    .join('.');

// "Sign in with Google" over HTTP, with Google's token endpoint faked.
describe('Google sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  const env = { ...process.env };
  /** What Google answers for each code. */
  const google = new Map<string, { status?: number; body: unknown }>();
  const tokenRequests: URLSearchParams[] = [];

  const http = () => request(app.getHttpServer());
  const email = (label: string) => {
    const address = `${label}-${randomUUID()}@test.local`;
    emails.push(address);
    return address;
  };
  /** A code Google will exchange for an ID token with these claims. */
  const code = (claims: Record<string, unknown>) => {
    const c = randomUUID();
    google.set(c, {
      body: {
        access_token: 'at',
        id_token: idToken({
          iss: 'https://accounts.google.com',
          aud: CLIENT_ID,
          exp: Math.floor(Date.now() / 1000) + 3600,
          email_verified: true,
          ...claims,
        }),
      },
    });
    return c;
  };
  const signIn = (c: string) =>
    http().post('/auth/google').send({ code: c, codeVerifier: VERIFIER });

  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    process.env.APP_URL = 'https://app.test';
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== TOKEN_URL) return realFetch(input, init);
      const params = new URLSearchParams(init?.body as URLSearchParams);
      tokenRequests.push(params);
      const answer = google.get(params.get('code') ?? '') ?? {
        status: 400,
        body: { error: 'invalid_grant' },
      };
      return new Response(JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
    process.env = env;
  });

  it("sends the browser to Google's sign-in page with PKCE", async () => {
    const state = 's'.repeat(43);
    const res = await http()
      .post('/auth/google/start')
      .send({ state, codeChallenge: CHALLENGE })
      .expect(200);
    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: 'https://app.test/api/auth/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
    });

    await http()
      .post('/auth/google/start')
      .send({ state: 'short', codeChallenge: CHALLENGE })
      .expect(400);
    await http()
      .post('/auth/google/start')
      .send({ state, codeChallenge: 'not a challenge' })
      .expect(400);
  });

  it('creates an account on the first sign-in and finds it again after', async () => {
    const address = email('new');
    const sub = randomUUID();
    const first = await signIn(
      code({ sub, email: address.toUpperCase(), name: 'Ada Lovelace' }),
    ).expect(200);
    expect(first.body).toMatchObject({
      user: {
        email: address,
        name: 'Ada Lovelace',
        onboarding: 'CONNECT_AI',
      },
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
    });
    expect(first.body.user.emailVerifiedAt).not.toBeNull();
    // The exchange sent the verifier and the web app's callback.
    expect(Object.fromEntries(tokenRequests.at(-1)!)).toMatchObject({
      grant_type: 'authorization_code',
      code_verifier: VERIFIER,
      redirect_uri: 'https://app.test/api/auth/google/callback',
      client_id: CLIENT_ID,
      client_secret: 'test-secret',
    });

    const token = first.body.accessToken as string;
    await http()
      .get('/auth/me')
      .auth(token, { type: 'bearer' })
      .expect(200)
      .expect((res) => expect(res.body.hasPassword).toBe(false));
    // Set up like a registration: a default organisation.
    await http()
      .get('/organisations')
      .auth(token, { type: 'bearer' })
      .expect(200)
      .expect((res) => expect(res.body).toHaveLength(1));

    const again = await signIn(code({ sub, email: address })).expect(200);
    expect(again.body.user.id).toBe(first.body.user.id);
  });

  it("links an existing account by verified email, dropping a password it hadn't proven", async () => {
    const address = email('existing');
    const registered = await http()
      .post('/auth/register')
      .send({ email: address, password: 'password123' })
      .expect(201);
    const sub = randomUUID();

    const res = await signIn(code({ sub, email: address })).expect(200);
    expect(res.body.user.id).toBe(registered.body.user.id);

    // The password (maybe set by whoever registered the address first) and
    // its sessions are gone.
    await http()
      .post('/auth/login')
      .send({ email: address, password: 'password123' })
      .expect(401);
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: registered.body.refreshToken })
      .expect(401);

    // The owner can set a new one without a current password.
    const token = res.body.accessToken as string;
    await http()
      .post('/auth/me/password')
      .auth(token, { type: 'bearer' })
      .send({ newPassword: 'newpassword123' })
      .expect(204);
    await http()
      .post('/auth/login')
      .send({ email: address, password: 'newpassword123' })
      .expect(200);

    // Already linked: another Google account with the same email is refused.
    await signIn(code({ sub: randomUUID(), email: address })).expect(409);
  });

  it('refuses unverified emails, tokens for someone else, expired tokens and bad codes', async () => {
    await signIn(
      code({
        sub: randomUUID(),
        email: email('unverified'),
        email_verified: false,
      }),
    ).expect(401);
    await signIn(
      code({ sub: randomUUID(), email: email('aud'), aud: 'another-app' }),
    ).expect(401);
    await signIn(
      code({
        sub: randomUUID(),
        email: email('iss'),
        iss: 'https://evil.test',
      }),
    ).expect(401);
    await signIn(
      code({
        sub: randomUUID(),
        email: email('expired'),
        exp: Math.floor(Date.now() / 1000) - 3600,
      }),
    ).expect(401);
    await signIn('a-code-google-never-gave').expect(401);
    await http()
      .post('/auth/google')
      .send({ code: 'x', codeVerifier: 'too-short' })
      .expect(400);
  });

  it('deletes a Google-only account without asking for a password', async () => {
    const address = email('delete');
    const res = await signIn(
      code({ sub: randomUUID(), email: address }),
    ).expect(200);
    const token = res.body.accessToken as string;
    await http()
      .delete('/auth/me')
      .auth(token, { type: 'bearer' })
      .send({})
      .expect(204);
    await http().get('/auth/me').auth(token, { type: 'bearer' }).expect(401);
  });
  it('hands a sign-in from the browser to the desktop app, once, with its secret', async () => {
    const secret = randomBytes(32).toString('base64url');
    const desktopChallenge = createHash('sha256')
      .update(secret)
      .digest('base64url');
    const address = email('desktop');
    const sub = randomUUID();
    const desktopSignIn = () =>
      http()
        .post('/auth/google')
        .send({
          code: code({ sub, email: address }),
          codeVerifier: VERIFIER,
          desktopChallenge,
        })
        .expect(200);
    const redeem = (c: string, verifier: string) =>
      http().post('/auth/desktop').send({ code: c, verifier });

    // The browser gets a one-time code, not a session.
    const first = await desktopSignIn();
    expect(Object.keys(first.body)).toEqual(['handoff']);

    // A wrong secret is refused, and spends the code.
    await redeem(
      first.body.handoff,
      randomBytes(32).toString('base64url'),
    ).expect(401);
    await redeem(first.body.handoff, secret).expect(401);

    // The app, with its secret: signed in; once only.
    const second = await desktopSignIn();
    const signedIn = await redeem(second.body.handoff, secret).expect(200);
    expect(signedIn.body).toMatchObject({
      user: { email: address },
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
    });
    await redeem(second.body.handoff, secret).expect(401);

    // Not after two minutes.
    const third = await desktopSignIn();
    await prisma.desktopSignIn.updateMany({
      where: { user: { email: address } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await redeem(third.body.handoff, secret).expect(401);

    await redeem('x', secret).expect(400);
  });
});
