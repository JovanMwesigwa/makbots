import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { HyperliquidModule } from '../integrations/hyperliquid/hyperliquid.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { TradingModule } from '../trading/trading.module.js';
import { UsersModule } from '../users/users.module.js';
import { MarketTape } from './market-tape.js';
import { SessionQueue } from './session-queue.js';
import { SessionTools } from './session.tools.js';
import { TradingSessionTimers } from './trading-session-timers.js';
import { TradingSessionsController } from './trading-sessions.controller.js';
import { TradingSessionsService } from './trading-sessions.service.js';
import { TradingStrategiesController } from './trading-strategies.controller.js';
import { TradingStrategiesService } from './trading-strategies.service.js';

/**
 * Trading sessions: a group chat's agents trading Hyperliquid perps on
 * their own from a budget, on paper or live (trading-sessions.service.ts),
 * checked every 15 s on the heartbeat (TradingSessionTimers), with the
 * agents' tools by role (session.tools.ts). Strategies to start one from:
 * ours and the user's own (trading-strategies.service.ts).
 */
@Module({
  imports: [
    ConversationsModule,
    HyperliquidModule,
    IntegrationsModule,
    TradingModule,
    UsersModule,
  ],
  controllers: [TradingSessionsController, TradingStrategiesController],
  providers: [
    MarketTape,
    SessionQueue,
    TradingSessionsService,
    SessionTools,
    TradingSessionTimers,
    TradingStrategiesService,
  ],
})
export class TradingSessionsModule {}
