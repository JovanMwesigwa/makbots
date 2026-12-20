import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { serve } from 'inngest/express';
import { AppModule, ObserveInstrument } from './app.module.js';
import { AgentReplyFunction } from './conversations/agent-reply.function.js';
import { functions, inngest } from './inngest/index.js';
import { PlaybookRunFunction } from './playbooks/playbook-run.function.js';
import { ScheduleRunFunction } from './schedules/schedule-run.function.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });
  // Inngest sends step results back in request bodies: allow up to 10 MB.
  app.useBodyParser('json', { limit: '10mb' });
  // A sync (PUT) registers this endpoint's address with Inngest Cloud. Behind
  // Cloudflare requests arrive as http://, so in production it must come from
  // INNGEST_SERVE_ORIGIN: refuse to register a wrong one without it.
  app.use('/api/inngest', (req: Request, res: Response, next: NextFunction) => {
    if (
      req.method === 'PUT' &&
      !process.env.INNGEST_DEV &&
      !process.env.INNGEST_SERVE_ORIGIN
    ) {
      res.status(409).json({
        message: "INNGEST_SERVE_ORIGIN isn't set: not syncing with Inngest.",
      });
      return;
    }
    next();
  });
  // The Inngest endpoint. Plain Express middleware, so it sits outside Nest's
  // auth guards; Inngest Cloud requests are verified with INNGEST_SIGNING_KEY.
  // Functions that need Nest's services are built by providers: add them here.
  // Checks due at a time (sessions, position watches, orders) and the sweeps
  // aren't here: they run on the heartbeat (src/timers).
  app.use(
    '/api/inngest',
    serve({
      client: inngest,
      functions: [
        ...functions,
        app.get(AgentReplyFunction).fn,
        app.get(ScheduleRunFunction).fn,
        app.get(PlaybookRunFunction).fn,
      ],
    }),
  );
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
