import { Inject, Injectable } from '@nestjs/common';
import { ToolInputError } from '../integration-tools.js';
import type { LiveVenue, PredictionVenue } from './prediction-venue.js';

/** The venues makbots trades on (predictions.module.ts provides them). */
export const PREDICTION_VENUES = Symbol('PREDICTION_VENUES');

/** The prediction venues, by key. */
@Injectable()
export class PredictionVenues {
  private readonly byKey: Map<string, PredictionVenue>;

  constructor(@Inject(PREDICTION_VENUES) venues: PredictionVenue[]) {
    this.byKey = new Map(venues.map((v) => [v.key, v]));
  }

  all(): PredictionVenue[] {
    return [...this.byKey.values()];
  }

  keys(): string[] {
    return [...this.byKey.keys()];
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  /** The venue, or a ToolInputError naming the ones there are. */
  get(key: string): PredictionVenue {
    const venue = this.byKey.get(key);
    if (!venue)
      throw new ToolInputError(
        `There's no prediction market venue "${key}": it's one of ${this.keys().join(', ')}.`,
      );
    return venue;
  }

  /** The venue's real bets, or a ToolInputError saying it has none yet. */
  live(key: string): { venue: PredictionVenue; live: LiveVenue } {
    const venue = this.get(key);
    if (!venue.live)
      throw new ToolInputError(
        `Live bets on ${venue.name} aren't available yet: paper bets are (prediction_paper_buy).`,
      );
    return { venue, live: venue.live };
  }
}
