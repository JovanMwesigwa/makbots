import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AgentsModule } from './agents/agents.module.js';
import { AiModule } from './ai/ai.module.js';
import { ConversationsModule } from './conversations/conversations.module.js';
import { GoogleCalendarModule } from './integrations/google-calendar/google-calendar.module.js';
import { GmailModule } from './integrations/gmail/gmail.module.js';
import { GitHubModule } from './integrations/github/github.module.js';
import { LinearModule } from './integrations/linear/linear.module.js';
import { SlackModule } from './integrations/slack/slack.module.js';
import { AltanaModule } from './integrations/altana/altana.module.js';
import { WalletModule } from './integrations/wallet/wallet.module.js';
import { PrivyBridgeModule } from './integrations/privy-bridge/privy-bridge.module.js';
import { RelayModule } from './integrations/relay/relay.module.js';
import { JupiterModule } from './integrations/jupiter/jupiter.module.js';
import { ZeroXModule } from './integrations/zerox/zerox.module.js';
import { CowModule } from './integrations/cow/cow.module.js';
import { HyperliquidModule } from './integrations/hyperliquid/hyperliquid.module.js';
import { PredictionsModule } from './integrations/predictions/predictions.module.js';
import { UniswapModule } from './integrations/uniswap/uniswap.module.js';
import { AaveModule } from './integrations/aave/aave.module.js';
import { TextileModule } from './integrations/textile/textile.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { SecretsModule } from './common/secrets/secrets.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { OrganisationsModule } from './organisations/organisations.module.js';
import { TimersModule } from './timers/timers.module.js';
import { CleanupModule } from './cleanup/cleanup.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PlaybooksModule } from './playbooks/playbooks.module.js';
import { SchedulesModule } from './schedules/schedules.module.js';
import { TradingModule } from './trading/trading.module.js';
import { TeamChatModule } from './team-chat/team-chat.module.js';
import { TelegramModule } from './telegram/telegram.module.js';
import { TradingSessionsModule } from './trading-sessions/trading-sessions.module.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'backend',
    }),
    PrismaModule,
    TimersModule,
    CleanupModule,
    SecretsModule,
    // Global guard: every route needs a bearer token unless it's @Public().
    // Must come before AuthorizationModule, whose guard reads the user it sets.
    AuthenticationModule.forRoot({
      accessToken: { key: requiredEnv('JWT_SECRET'), ttl: '15m' },
      // Signed in until they sign out: a token unused for 90 days expires,
      // and a sign-in lasts a year at most however often it's renewed.
      refreshToken: { ttl: '90d', absoluteTtl: '365d' },
    }),
    // Global guard: denies any route without @Can(), @Can.Anyone() or @Public().
    AuthorizationModule.forRoot(),
    AuthModule,
    OrganisationsModule,
    AgentsModule,
    SettingsModule,
    AiModule,
    ConversationsModule,
    IntegrationsModule,
    GoogleCalendarModule,
    GmailModule,
    GitHubModule,
    LinearModule,
    SlackModule,
    // The user's own Privy app's wallet (bring your own keys).
    WalletModule,
    PrivyBridgeModule,
    RelayModule,
    JupiterModule,
    ZeroXModule,
    CowModule,
    HyperliquidModule,
    PredictionsModule,
    AltanaModule,
    UniswapModule,
    AaveModule,
    TextileModule,
    SchedulesModule,
    TradingModule,
    PlaybooksModule,
    TelegramModule,
    TradingSessionsModule,
    TeamChatModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Auto-validation (https://docs.nestjs.com/application/validation#auto-validation):
    // every DTO-typed @Body/@Query is checked with class-validator, 400 otherwise.
    // Bound as APP_PIPE rather than app.useGlobalPipes() so tests' apps get it too.
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true, // strip properties without decorators (no mass assignment)
        forbidNonWhitelisted: true, // ...and answer 400 for them instead of silently dropping
        transform: true, // run @Transform()s and hand handlers DTO instances
      }),
    },
  ],
})
export class AppModule {}
