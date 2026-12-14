import { Injectable } from '@nestjs/common';
import type { TradeOrder } from '../generated/prisma/client.js';

/** An order's state on its exchange now, with what traded once it filled (in units). */
export type TradeOrderState =
  | { status: 'open' }
  | { status: 'filled'; sold: string; bought: string }
  | { status: 'cancelled' | 'expired' };

/** An exchange whose orders fill later, as the orders service needs it. */
export interface TradeProvider {
  /** As people read it, e.g. "CoW Protocol". */
  name: string;
  /** The order's state on the exchange now. */
  state(order: TradeOrder): Promise<TradeOrderState>;
  /** Cancels it from the user's wallet. Throws with a reason people can read if it can't. */
  cancel(order: TradeOrder): Promise<void>;
}

/**
 * The exchanges orders are tracked on: each registers itself under its key
 * (TradeOrder.provider), so the orders service needn't know them.
 */
@Injectable()
export class TradeProviders {
  private readonly providers = new Map<string, TradeProvider>();

  register(key: string, provider: TradeProvider): void {
    this.providers.set(key, provider);
  }

  get(key: string): TradeProvider | undefined {
    return this.providers.get(key);
  }
}
