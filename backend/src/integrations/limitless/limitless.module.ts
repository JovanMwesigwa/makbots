import { Module } from '@nestjs/common';
import { LimitlessApi } from './limitless.api.js';
import { LimitlessVenue } from './limitless.venue.js';

/** Limitless as a prediction venue (limitless.integration.ts): its markets, read-only and on paper. */
@Module({
  providers: [LimitlessApi, LimitlessVenue],
  exports: [LimitlessVenue],
})
export class LimitlessModule {}
