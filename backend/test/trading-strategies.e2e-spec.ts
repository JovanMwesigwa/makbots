import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { STRATEGY_TEMPLATES } from '../src/trading-sessions/strategy-templates.js';

// Strategies to start a trading session from: ours for everyone, and the
// ones a user saves, which only they see and can delete.
describe('Trading strategies (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  const http = () => request(app.getHttpServer());
  const auth = { type: 'bearer' as const };

  async function account(label: string) {
    const email = `${label}-${randomUUID()}@test.local`;
    emails.push(email);
    const { body } = await http()
      .post('/auth/register')
      .send({ email, password: 'password123' })
      .expect(201);
    const token = body.accessToken as string;
    const orgs = await http().get('/organisations').auth(token, auth);
    return { token, orgId: orgs.body[0].id as string };
  }

  const saved = {
    name: 'My scalper',
    summary: 'Quick ETH trades',
    budgetUsd: 25,
    minutes: 120,
    rules: {
      markets: ['ETH', ' ETH', 'BTC'],
      maxLeverage: 3,
      stopLossPercent: 15,
      maxOpenPositions: 2,
      maxTradePercent: 50,
      maxDrawdownPercent: 20,
      riskLevel: 30,
    },
    briefs: { trader: '  Take profit fast.  ', analyst: '' },
  };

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

  it('lists ours, saves the user’s own, and deletes only theirs', async () => {
    const me = await account('strategies');
    const other = await account('strategies-other');
    const base = `/organisations/${me.orgId}/trading-strategies`;

    const first = await http().get(base).auth(me.token, auth).expect(200);
    expect(first.body).toHaveLength(STRATEGY_TEMPLATES.length);
    expect(first.body[0]).toMatchObject({
      id: STRATEGY_TEMPLATES[0].key,
      own: false,
      name: STRATEGY_TEMPLATES[0].name,
    });

    const { body: mine } = await http()
      .post(base)
      .auth(me.token, auth)
      .send(saved)
      .expect(201);
    expect(mine).toMatchObject({
      own: true,
      name: 'My scalper',
      budgetUsd: 25,
      minutes: 120,
      rules: { markets: ['ETH', 'BTC'], maxLeverage: 3, riskLevel: 30 },
      briefs: { trader: 'Take profit fast.' },
    });

    const after = await http().get(base).auth(me.token, auth).expect(200);
    expect(after.body.at(-1)).toMatchObject({ id: mine.id, own: true });

    // Limits out of bounds, or a brief for no role, are refused.
    await http()
      .post(base)
      .auth(me.token, auth)
      .send({ ...saved, rules: { ...saved.rules, maxLeverage: 80 } })
      .expect(400);
    await http()
      .post(base)
      .auth(me.token, auth)
      .send({ ...saved, briefs: { boss: 'Hi' } })
      .expect(400);
    await http()
      .post(base)
      .auth(me.token, auth)
      .send({ ...saved, rules: { ...saved.rules, riskLevel: 120 } })
      .expect(400);

    // Someone else can't see into or delete from it.
    await http().get(base).auth(other.token, auth).expect(403);
    await http()
      .delete(`/organisations/${other.orgId}/trading-strategies/${mine.id}`)
      .auth(other.token, auth)
      .expect(404);

    await http().delete(`${base}/${mine.id}`).auth(me.token, auth).expect(204);
    await http().delete(`${base}/${mine.id}`).auth(me.token, auth).expect(404);
    const last = await http().get(base).auth(me.token, auth).expect(200);
    expect(last.body).toHaveLength(STRATEGY_TEMPLATES.length);
  });
});
