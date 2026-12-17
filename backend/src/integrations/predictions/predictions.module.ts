import { LIMITLESS_ON } from './prediction-permissions.js';
import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { TradingModule } from '../../trading/trading.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { LimitlessModule } from '../limitless/limitless.module.js';
import { LimitlessVenue } from '../limitless/limitless.venue.js';
import { PolymarketModule } from '../polymarket/polymarket.module.js';
import { PolymarketVenue } from '../polymarket/polymarket.venue.js';
import { PredictionActions } from './prediction-actions.js';
import { PredictionCardBets } from './prediction-card-bets.js';
import { PredictionCompare } from './prediction-compare.js';
import { PredictionLive } from './prediction-live.js';
import {
  PredictionSettleFunction,
  PredictionSettler,
} from './prediction-settle.js';
import { PredictionSettleQueue } from './prediction-settle-queue.js';
import type { PredictionVenue } from './prediction-venue.js';
import { PREDICTION_VENUES, PredictionVenues } from './prediction-venues.js';
import { PredictionsController } from './predictions.controller.js';
import { Predictions } from './predictions.service.js';
import { PredictionTools } from './predictions.tools.js';

/**
 * Prediction markets on every venue (prediction-venue.ts): the agent's
 * prediction_* tools, paper and live bets, settling, rules and approvals,
 * written once. Each venue is its own module providing a PredictionVenue;
 * a new one is imported here and added to PREDICTION_VENUES.
 */
@Module({
  imports: [
    IntegrationsModule,
    ToolsModule,
    TradingModule,
    PolymarketModule,
    // Off for now (LIMITLESS_ON).
    ...(LIMITLESS_ON ? [LimitlessModule] : []),
  ],
  controllers: [PredictionsController],
  providers: [
    {
      provide: PREDICTION_VENUES,
      useFactory: (...venues: PredictionVenue[]) => venues,
      inject: [PolymarketVenue, ...(LIMITLESS_ON ? [LimitlessVenue] : [])],
    },
    PredictionVenues,
    PredictionSettleQueue,
    Predictions,
    PredictionCompare,
    PredictionLive,
    PredictionSettler,
    PredictionSettleFunction,
    PredictionTools,
    PredictionActions,
    PredictionCardBets,
  ],
  exports: [PredictionSettleFunction, PredictionVenues],
})
export class PredictionsModule {}
