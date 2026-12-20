import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// The whole API over HTTP: sign up, organisations, members and roles.
describe('API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  const orgIds: string[] = [];
  const password = 'password123';

  const http = () => request(app.getHttpServer());
  const register = async (label: string) => {
    const email = `${label}-${randomUUID()}@test.local`;
    emails.push(email);
    const res = await http()
      .post('/auth/register')
      .send({ email, password })
      .expect(201);
    return res.body as {
      user: {
        id: string;
        email: string;
        onboarding: string | null;
        pinnedChats: string[];
        chatOrder: string[];
      };
      accessToken: string;
      refreshToken: string;
    };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 })) // fast hashes in tests
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({ where: { id: { in: orgIds } } });
    // Default organisations created at registration.
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  describe('auth', () => {
    it('gives every new account a default organisation with its agents', async () => {
      const { accessToken } = await register('maya');
      const orgs = await http()
        .get('/organisations')
        .auth(accessToken, { type: 'bearer' })
        .expect(200);
      expect(orgs.body).toEqual([
        expect.objectContaining({ name: 'Default', role: 'ADMIN' }),
      ]);
      await http()
        .get(`/organisations/${orgs.body[0].id}/agents`)
        .auth(accessToken, { type: 'bearer' })
        .expect(200)
        .expect((res) => expect(res.body).toHaveLength(4));
    });

    it('registers, signs in, refreshes once and signs out', async () => {
      const { user, refreshToken } = await register('auth');
      expect(user).not.toHaveProperty('passwordHash');

      await http()
        .post('/auth/register')
        .send({ email: user.email.toUpperCase(), password })
        .expect(409);
      await http()
        .post('/auth/login')
        .send({ email: user.email, password: 'wrong-pass' })
        .expect(401);
      const login = await http()
        .post('/auth/login')
        .send({ email: user.email, password })
        .expect(200);

      await http().get('/auth/me').expect(401);
      await http()
        .get('/auth/me')
        .auth(login.body.accessToken, { type: 'bearer' })
        .expect(200)
        .expect((res) => expect(res.body.email).toBe(user.email));

      const refreshed = await http()
        .post('/auth/refresh')
        .send({ refreshToken })
        .expect(200);
      // A reuse moments later is the same client's requests racing (e.g.
      // across serverless instances): it gets its own successor.
      const raced = await http()
        .post('/auth/refresh')
        .send({ refreshToken })
        .expect(200);
      expect(raced.body.refreshToken).not.toBe(refreshed.body.refreshToken);

      // After the grace, a reuse is a theft: 401 and the family is revoked.
      await prisma.refreshToken.updateMany({
        where: { userId: user.id, usedAt: { not: null } },
        data: { usedAt: new Date(Date.now() - 2 * 60_000) },
      });
      await http().post('/auth/refresh').send({ refreshToken }).expect(401); // reuse
      await http()
        .post('/auth/refresh')
        .send({ refreshToken: refreshed.body.refreshToken })
        .expect(401); // family revoked

      await http()
        .post('/auth/logout')
        .send({ refreshToken: login.body.refreshToken })
        .expect(204);
      await http()
        .post('/auth/refresh')
        .send({ refreshToken: login.body.refreshToken })
        .expect(401);
    });

    it('updates the profile, changes the password and deletes the account', async () => {
      const { user, accessToken } = await register('profile');
      await http()
        .patch('/auth/me')
        .auth(accessToken, { type: 'bearer' })
        .send({ name: 'Ada' })
        .expect(200)
        .expect((res) => expect(res.body.name).toBe('Ada'));

      // Setup: a new account starts at connecting its AI, moves on, finishes.
      expect(user.onboarding).toBe('CONNECT_AI');
      const me = () =>
        http().patch('/auth/me').auth(accessToken, { type: 'bearer' });
      await me()
        .send({ onboarding: 'MEET_TEAM' })
        .expect(200)
        .expect((res) => expect(res.body.onboarding).toBe('MEET_TEAM'));
      await me().send({ onboarding: 'SOMEWHERE' }).expect(400);
      await me()
        .send({ onboarding: null })
        .expect(200)
        .expect((res) => expect(res.body.onboarding).toBeNull());

      // Pinned chats: kept in the order given; ids only.
      expect(user).toMatchObject({ pinnedChats: [] });
      const pins = [crypto.randomUUID(), crypto.randomUUID()];
      await me()
        .send({ pinnedChats: pins })
        .expect(200)
        .expect((res) => expect(res.body.pinnedChats).toEqual(pins));
      await me()
        .send({ pinnedChats: ['not-an-id'] })
        .expect(400);

      // The sidebar's order: kept as given, beside the pins.
      expect(user).toMatchObject({ chatOrder: [] });
      const order = [crypto.randomUUID(), crypto.randomUUID()];
      await me()
        .send({ chatOrder: order })
        .expect(200)
        .expect((res) => {
          expect(res.body.chatOrder).toEqual(order);
          expect(res.body.pinnedChats).toEqual(pins);
        });
      await me()
        .send({ chatOrder: ['not-an-id'] })
        .expect(400);

      await http()
        .post('/auth/me/password')
        .auth(accessToken, { type: 'bearer' })
        .send({ currentPassword: 'wrong-pass', newPassword: 'newpassword123' })
        .expect(401);
      await http()
        .post('/auth/me/password')
        .auth(accessToken, { type: 'bearer' })
        .send({ currentPassword: password, newPassword: 'newpassword123' })
        .expect(204);
      await http()
        .post('/auth/login')
        .send({ email: user.email, password })
        .expect(401);
      await http()
        .post('/auth/login')
        .send({ email: user.email, password: 'newpassword123' })
        .expect(200);

      await http()
        .delete('/auth/me')
        .auth(accessToken, { type: 'bearer' })
        .send({ password: 'newpassword123' })
        .expect(204);
      await http()
        .get('/auth/me')
        .auth(accessToken, { type: 'bearer' })
        .expect(401);
    });
  });

  describe('organisations and members', () => {
    it('enforces ADMIN and MEMBER roles', async () => {
      const admin = await register('admin');
      const member = await register('member');
      const outsider = await register('outsider');

      await http()
        .post('/organisations')
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ name: '', website: 'javascript:alert(1)' })
        .expect(400);
      const created = await http()
        .post('/organisations')
        .auth(admin.accessToken, { type: 'bearer' })
        .send({
          name: 'Makbots',
          website: 'https://makbots.test',
          about: 'We build bots',
        })
        .expect(201);
      const orgId: string = created.body.id;
      orgIds.push(orgId);

      await http()
        .get(`/organisations/${orgId}/agents`)
        .auth(admin.accessToken, { type: 'bearer' })
        .expect(200)
        .expect((res) => {
          expect(res.body).toHaveLength(4);
          expect(res.body[0]).toMatchObject({
            name: 'mak',
            role: 'Head trader',
          });
        });

      await http()
        .get('/organisations')
        .auth(admin.accessToken, { type: 'bearer' })
        .expect(200)
        .expect((res) =>
          // Their default organisation (from registration) and this one.
          expect(res.body).toEqual([
            expect.objectContaining({
              name: 'Default',
              role: 'ADMIN',
            }),
            expect.objectContaining({ id: orgId, role: 'ADMIN' }),
          ]),
        );

      // Only admins add members; unknown email is a 404, duplicates a 409.
      await http()
        .post(`/organisations/${orgId}/members`)
        .auth(member.accessToken, { type: 'bearer' })
        .send({ email: member.user.email })
        .expect(403);
      await http()
        .post(`/organisations/${orgId}/members`)
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ email: member.user.email })
        .expect(201)
        .expect((res) =>
          expect(res.body).toMatchObject({
            role: 'MEMBER',
            user: { id: member.user.id },
          }),
        );
      await http()
        .post(`/organisations/${orgId}/members`)
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ email: member.user.email })
        .expect(409);
      await http()
        .post(`/organisations/${orgId}/members`)
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ email: `nobody-${randomUUID()}@test.local` })
        .expect(404);

      // Members read; only admins write.
      await http()
        .get(`/organisations/${orgId}`)
        .auth(member.accessToken, { type: 'bearer' })
        .expect(200);
      await http()
        .get(`/organisations/${orgId}/members`)
        .auth(member.accessToken, { type: 'bearer' })
        .expect(200);
      await http()
        .get(`/organisations/${orgId}`)
        .auth(outsider.accessToken, { type: 'bearer' })
        .expect(403);
      await http()
        .patch(`/organisations/${orgId}`)
        .auth(member.accessToken, { type: 'bearer' })
        .send({ name: 'Hijacked' })
        .expect(403);
      await http()
        .patch(`/organisations/${orgId}`)
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ about: 'Updated' })
        .expect(200);
      await http()
        .delete(`/organisations/${orgId}`)
        .auth(member.accessToken, { type: 'bearer' })
        .expect(403);

      // The last admin can't be demoted or leave; after promoting someone, they can.
      await http()
        .patch(`/organisations/${orgId}/members/${admin.user.id}`)
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ role: 'MEMBER' })
        .expect(409);
      await http()
        .patch(`/organisations/${orgId}/members/${member.user.id}`)
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ role: 'ADMIN' })
        .expect(200);
      await http()
        .delete(`/organisations/${orgId}/members/${admin.user.id}`)
        .auth(admin.accessToken, { type: 'bearer' })
        .expect(204);
      await http()
        .get(`/organisations/${orgId}`)
        .auth(admin.accessToken, { type: 'bearer' })
        .expect(403);

      await http()
        .delete(`/organisations/${orgId}`)
        .auth(member.accessToken, { type: 'bearer' })
        .expect(204);
      await http()
        .get(`/organisations/${orgId}`)
        .auth(member.accessToken, { type: 'bearer' })
        .expect(403);
    });
  });

  describe('agents', () => {
    it('lets members read agents and only admins change them', async () => {
      const admin = await register('agent-admin');
      const member = await register('agent-member');
      const bearer = (token: string) =>
        [token, { type: 'bearer' as const }] as const;

      const org = await http()
        .post('/organisations')
        .auth(...bearer(admin.accessToken))
        .send({ name: 'Agents Inc' })
        .expect(201);
      const orgId: string = org.body.id;
      orgIds.push(orgId);
      await http()
        .post(`/organisations/${orgId}/members`)
        .auth(...bearer(admin.accessToken))
        .send({ email: member.user.email })
        .expect(201);
      const base = `/organisations/${orgId}/agents`;

      // The 4 defaults, in order.
      const list = await http()
        .get(base)
        .auth(...bearer(member.accessToken))
        .expect(200);
      expect(list.body.map((a: { name: string }) => a.name)).toEqual([
        'mak',
        'koko',
        'boki',
        'tiko',
      ]);
      const mak = list.body[0];
      // Each default looks like its character.
      expect(mak.avatar).toBe('mak');

      // Create: admin only, names unique per organisation, tool keys normalised.
      const agent = {
        name: 'zuri',
        role: 'Grants writer',
        avatar: 'nori',
        tools: [' Gmail ', 'notion', 'gmail'],
      };
      await http()
        .post(base)
        .auth(...bearer(member.accessToken))
        .send(agent)
        .expect(403);
      await http()
        .post(base)
        .auth(...bearer(admin.accessToken))
        .send({ name: 'mak', role: 'x' })
        .expect(409);
      await http()
        .post(base)
        .auth(...bearer(admin.accessToken))
        .send({ ...agent, tools: ['not a key!'] })
        .expect(400);
      await http()
        .post(base)
        .auth(...bearer(admin.accessToken))
        .send({ ...agent, avatar: 'nobody' })
        .expect(400);
      const created = await http()
        .post(base)
        .auth(...bearer(admin.accessToken))
        .send(agent)
        .expect(201)
        .expect((res) =>
          expect(res.body).toMatchObject({
            name: 'zuri',
            avatar: 'nori',
            instructions: '',
            memory: '',
            tools: ['gmail', 'notion'],
            position: 4,
          }),
        );
      const zuriId: string = created.body.id;

      // Read one.
      await http()
        .get(`${base}/${mak.id}`)
        .auth(...bearer(member.accessToken))
        .expect(200);

      // Update: admin only; null is refused; renaming onto another agent is a 409.
      await http()
        .patch(`${base}/${mak.id}`)
        .auth(...bearer(member.accessToken))
        .send({ memory: 'x' })
        .expect(403);
      await http()
        .patch(`${base}/${mak.id}`)
        .auth(...bearer(admin.accessToken))
        .send({ memory: null })
        .expect(400);
      await http()
        .patch(`${base}/${zuriId}`)
        .auth(...bearer(admin.accessToken))
        .send({ name: 'mak' })
        .expect(409);
      await http()
        .patch(`${base}/${mak.id}`)
        .auth(...bearer(admin.accessToken))
        .send({
          memory: 'Board meeting moved to Thursdays.',
          tools: ['telegram'],
        })
        .expect(200)
        .expect((res) =>
          expect(res.body).toMatchObject({
            memory: 'Board meeting moved to Thursdays.',
            tools: ['telegram'],
            role: 'Head trader',
          }),
        );

      // Agents are scoped to their organisation: another org's URL finds nothing.
      const other = await http()
        .post('/organisations')
        .auth(...bearer(admin.accessToken))
        .send({ name: 'Other Org' })
        .expect(201);
      orgIds.push(other.body.id);
      await http()
        .get(`/organisations/${other.body.id}/agents/${mak.id}`)
        .auth(...bearer(admin.accessToken))
        .expect(404);
      await http()
        .delete(`/organisations/${other.body.id}/agents/${mak.id}`)
        .auth(...bearer(admin.accessToken))
        .expect(404);

      // Delete: admin only.
      await http()
        .delete(`${base}/${zuriId}`)
        .auth(...bearer(member.accessToken))
        .expect(403);
      await http()
        .delete(`${base}/${zuriId}`)
        .auth(...bearer(admin.accessToken))
        .expect(204);
      await http()
        .get(`${base}/${zuriId}`)
        .auth(...bearer(admin.accessToken))
        .expect(404);
    });
  });

  describe('settings and agent models', () => {
    it("stores provider keys encrypted and resolves each agent's model", async () => {
      // Keys are tried with the provider before they're saved: answer
      // Anthropic's model list for the test key, reject any other.
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation((_url, init) => {
          const key = new Headers(init?.headers).get('x-api-key');
          return Promise.resolve(
            key === 'sk-ant-test-0123456789abcd'
              ? Response.json({
                  data: [
                    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' },
                  ],
                })
              : Response.json({ error: 'invalid x-api-key' }, { status: 401 }),
          );
        });
      onTestFinished(() => fetchSpy.mockRestore());
      const admin = await register('settings-admin');
      const member = await register('settings-member');
      const as = (token: string) =>
        [token, { type: 'bearer' as const }] as const;

      await http()
        .get('/ai/providers')
        .auth(...as(member.accessToken))
        .expect(200)
        .expect((res) => {
          expect(res.body).toHaveLength(10);
          expect(res.body[0]).toEqual({
            provider: 'ANTHROPIC',
            name: 'Anthropic (Claude)',
            description: 'Claude models',
            apiKeysUrl: 'https://console.anthropic.com/settings/keys',
          });
        });

      const org = await http()
        .post('/organisations')
        .auth(...as(admin.accessToken))
        .send({ name: 'Settings Co' })
        .expect(201);
      const orgId: string = org.body.id;
      orgIds.push(orgId);
      await http()
        .post(`/organisations/${orgId}/members`)
        .auth(...as(admin.accessToken))
        .send({ email: member.user.email })
        .expect(201);
      const settings = `/organisations/${orgId}/settings`;

      // New organisations start with no provider, no keys, nothing ready.
      const initial = await http()
        .get(settings)
        .auth(...as(member.accessToken))
        .expect(200);
      expect(initial.body).toMatchObject({
        defaultAiProvider: null,
        defaultModel: null,
      });
      expect(
        initial.body.providers.every(
          (p: { keyConfigured: boolean }) => !p.keyConfigured,
        ),
      ).toBe(true);
      expect(initial.body.agents).toHaveLength(4);
      expect(initial.body.agents.some((a: { ready: boolean }) => a.ready)).toBe(
        false,
      );

      // Keys: admin only, never returned, stored encrypted.
      const apiKey = 'sk-ant-test-0123456789abcd';
      await http()
        .put(`${settings}/providers/ANTHROPIC/key`)
        .auth(...as(member.accessToken))
        .send({ apiKey })
        .expect(403);
      await http()
        .put(`${settings}/providers/NOPE/key`)
        .auth(...as(admin.accessToken))
        .send({ apiKey })
        .expect(400);
      await http()
        .put(`${settings}/providers/ANTHROPIC/key`)
        .auth(...as(admin.accessToken))
        .send({ apiKey: 'sk-ant-wrong-0123456789' })
        .expect(422)
        .expect((res) =>
          expect(res.body.message).toMatch(/rejected this API key/),
        );
      expect(
        await prisma.aiProviderKey.count({ where: { organisationId: orgId } }),
      ).toBe(0);
      const withKey = await http()
        .put(`${settings}/providers/ANTHROPIC/key`)
        .auth(...as(admin.accessToken))
        .send({ apiKey })
        .expect(200);
      expect(JSON.stringify(withKey.body)).not.toContain(apiKey);
      // The first working key also sets the default model: every agent can run.
      expect(withKey.body).toMatchObject({
        defaultAiProvider: 'ANTHROPIC',
        defaultModel: 'claude-opus-5-5',
      });
      expect(
        withKey.body.agents.every((a: { ready: boolean }) => a.ready),
      ).toBe(true);
      expect(withKey.body.providers[0]).toMatchObject({
        provider: 'ANTHROPIC',
        keyConfigured: true,
        keyHint: '…abcd',
      });
      const stored = await prisma.aiProviderKey.findFirstOrThrow({
        where: { organisationId: orgId },
      });
      expect(stored.encryptedKey).not.toContain(apiKey);

      // Default model: provider and model together; admin only.
      await http()
        .patch(settings)
        .auth(...as(admin.accessToken))
        .send({ defaultModel: 'claude-opus-5-5' })
        .expect(400);
      await http()
        .patch(settings)
        .auth(...as(member.accessToken))
        .send({
          defaultAiProvider: 'ANTHROPIC',
          defaultModel: 'claude-opus-5-5',
        })
        .expect(403);
      const withDefault = await http()
        .patch(settings)
        .auth(...as(admin.accessToken))
        .send({
          defaultAiProvider: 'ANTHROPIC',
          defaultModel: 'claude-opus-5-5',
        })
        .expect(200);
      expect(
        withDefault.body.agents.every(
          (a: { ready: boolean; usesDefault: boolean }) =>
            a.ready && a.usesDefault,
        ),
      ).toBe(true);

      // One agent switches model; it needs its own provider's key to be ready.
      const agents = await http()
        .get(`/organisations/${orgId}/agents`)
        .auth(...as(admin.accessToken))
        .expect(200);
      const koko = agents.body.find((a: { name: string }) => a.name === 'koko');
      await http()
        .patch(`/organisations/${orgId}/agents/${koko.id}`)
        .auth(...as(admin.accessToken))
        .send({ model: 'claude-sonnet-5-5' })
        .expect(400);
      await http()
        .patch(`/organisations/${orgId}/agents/${koko.id}`)
        .auth(...as(admin.accessToken))
        .send({ aiProvider: 'OPENAI', model: 'not a model!' })
        .expect(400);
      await http()
        .patch(`/organisations/${orgId}/agents/${koko.id}`)
        .auth(...as(admin.accessToken))
        .send({ aiProvider: 'OPENAI', model: 'gpt-test' })
        .expect(200)
        .expect((res) =>
          expect(res.body).toMatchObject({
            aiProvider: 'OPENAI',
            model: 'gpt-test',
          }),
        );
      const mixed = await http()
        .get(settings)
        .auth(...as(admin.accessToken))
        .expect(200);
      expect(
        mixed.body.agents.find((a: { name: string }) => a.name === 'koko'),
      ).toMatchObject({
        usesDefault: false,
        effectiveAiProvider: 'OPENAI',
        effectiveModel: 'gpt-test',
        ready: false, // no OpenAI key yet
      });

      // Back to the default; remove the key.
      await http()
        .patch(`/organisations/${orgId}/agents/${koko.id}`)
        .auth(...as(admin.accessToken))
        .send({ aiProvider: null, model: null })
        .expect(200)
        .expect((res) =>
          expect(res.body).toMatchObject({ aiProvider: null, model: null }),
        );
      await http()
        .delete(`${settings}/providers/ANTHROPIC/key`)
        .auth(...as(admin.accessToken))
        .expect(204);
      await http()
        .delete(`${settings}/providers/ANTHROPIC/key`)
        .auth(...as(admin.accessToken))
        .expect(404);
    });
  });
});
