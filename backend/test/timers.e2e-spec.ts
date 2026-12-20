import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  HEARTBEAT_HEADER,
  heartbeatSignature,
} from '../src/timers/heartbeat-signature.js';
import { TimersService } from '../src/timers/timers.service.js';

describe('Timers (the heartbeat)', () => {
  let app: INestApplication<App>;
  let timers: TimersService;
  let prisma: PrismaService;
  const kind = `test-${Date.now()}`;
  const calls: string[] = [];
  /** What the handler answers per key: a time, null (done), or an error. */
  const answers = new Map<string, Date | null | Error>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    timers = app.get(TimersService);
    prisma = app.get(PrismaService);
    timers.register(
      kind,
      async (key) => {
        calls.push(key);
        const answer = answers.get(key) ?? null;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      { retryMs: 60_000 },
    );
  });

  afterAll(async () => {
    await prisma.timer.deleteMany({ where: { kind } });
    await app.close();
  });

  const row = (key: string) =>
    prisma.timer.findUnique({ where: { kind_key: { kind, key } } });
  const past = (ms: number) => new Date(Date.now() - ms);

  it('runs what is due once, plans what the check says is next, and drops what is done', async () => {
    const later = new Date(Date.now() + 60_000);
    answers.set('again', later);
    answers.set('done', null);
    await timers.plan(kind, 'again', past(1000));
    await timers.plan(kind, 'done', past(1000));
    await timers.plan(kind, 'not-yet', new Date(Date.now() + 60_000));

    await timers.heartbeat();
    expect(calls.sort()).toEqual(['again', 'done']);
    expect((await row('again'))?.dueAt).toEqual(later);
    expect(await row('again')).toMatchObject({ claimedUntil: null });
    expect(await row('done')).toBeNull();
    expect(await row('not-yet')).not.toBeNull();

    // Nothing due now: nothing runs.
    calls.length = 0;
    await timers.heartbeat();
    expect(calls).toEqual([]);
  });

  it('keeps the earlier time when planned twice, and retries a check that failed', async () => {
    const soon = new Date(Date.now() + 30_000);
    await timers.plan(kind, 'twice', soon);
    await timers.plan(kind, 'twice', new Date(Date.now() + 90_000));
    expect((await row('twice'))?.dueAt).toEqual(soon);

    answers.set('broken', new Error('exchange down'));
    await timers.plan(kind, 'broken', past(1000));
    const before = Date.now();
    await timers.heartbeat();
    const retry = (await row('broken'))!.dueAt.getTime();
    expect(retry).toBeGreaterThanOrEqual(before + 59_000);
  });

  it('takes a heartbeat only from the api-worker', async () => {
    await request(app.getHttpServer()).post('/internal/heartbeat').expect(404);
    await request(app.getHttpServer())
      .post('/internal/heartbeat')
      .set(HEARTBEAT_HEADER, 'not-it')
      .expect(404);
    answers.set('via-http', null);
    await timers.plan(kind, 'via-http', past(1000));
    const { body } = await request(app.getHttpServer())
      .post('/internal/heartbeat')
      .set(HEARTBEAT_HEADER, heartbeatSignature(process.env.JWT_SECRET!))
      .expect(200);
    expect(body.ran).toBeGreaterThanOrEqual(1);
    expect(await row('via-http')).toBeNull();
  });
});
