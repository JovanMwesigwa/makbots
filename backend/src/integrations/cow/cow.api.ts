import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { COW_API, COW_PATHS } from './cow-network.js';

/** What a sell order is quoted for. */
export interface CowQuoteRequest {
  sellToken: string;
  buyToken: string;
  receiver: string;
  from: string;
  kind: 'sell';
  sellAmountBeforeFee: string;
  appData: string;
  appDataHash: string;
  validFor: number;
  priceQuality: 'verified';
  signingScheme: 'eip712';
}

/** CoW's quote: what the amount gets now, after the network's cost (`feeAmount`, in the token sold). */
export interface CowQuote {
  quote: {
    sellAmount: string;
    buyAmount: string;
    feeAmount: string;
    validTo: number;
  };
  id?: number;
  verified: boolean;
  /** CoW's own fee, in basis points of the volume. */
  protocolFeeBps?: string;
}

/** An order to place, signed (EIP-712) by the wallet. */
export interface CowOrderCreation {
  sellToken: string;
  buyToken: string;
  receiver: string;
  sellAmount: string;
  buyAmount: string;
  validTo: number;
  feeAmount: '0';
  kind: 'sell';
  partiallyFillable: false;
  sellTokenBalance: 'erc20';
  buyTokenBalance: 'erc20';
  signingScheme: 'eip712';
  signature: string;
  from: string;
  appData: string;
  appDataHash: string;
  quoteId?: number;
}

export type CowStatus =
  'presignaturePending' | 'open' | 'fulfilled' | 'cancelled' | 'expired';

/** An order in CoW's book. */
export interface CowOrder {
  uid: string;
  owner: string;
  sellToken: string;
  buyToken: string;
  receiver?: string | null;
  sellAmount: string;
  buyAmount: string;
  validTo: number;
  kind: string;
  status: CowStatus;
  creationDate: string;
  executedSellAmount: string;
  executedBuyAmount: string;
}

/**
 * CoW Protocol's order book (api.cow.fi), per network: quotes, placing
 * signed orders, reading them, and cancelling them with a signed
 * cancellation. No key: CoW's public API.
 */
@Injectable()
export class CowApi {
  quote(chain: string, body: CowQuoteRequest): Promise<CowQuote> {
    return this.call(chain, '/api/v1/quote', { method: 'POST', body });
  }

  /** Places the order: its UID. */
  place(chain: string, body: CowOrderCreation): Promise<string> {
    return this.call(chain, '/api/v1/orders', { method: 'POST', body });
  }

  order(chain: string, uid: string): Promise<CowOrder> {
    return this.call(chain, `/api/v1/orders/${encodeURIComponent(uid)}`);
  }

  /** The wallet's orders, newest first. */
  orders(chain: string, owner: string, limit = 20): Promise<CowOrder[]> {
    return this.call(
      chain,
      `/api/v1/account/${encodeURIComponent(owner)}/orders?limit=${limit}`,
    );
  }

  async cancel(
    chain: string,
    body: { orderUids: string[]; signature: string; signingScheme: 'eip712' },
  ): Promise<void> {
    await this.call(chain, '/api/v1/orders', { method: 'DELETE', body });
  }

  private async call<T>(
    chain: string,
    path: string,
    opts: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {},
  ): Promise<T> {
    const network = COW_PATHS[chain];
    if (!network)
      throw new ToolInputError(`CoW Protocol doesn't run on "${chain}".`);
    let res: Response;
    try {
      res = await fetch(`${COW_API}/${network}${path}`, {
        method: opts.method ?? 'GET',
        headers: { 'content-type': 'application/json' },
        ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new IntegrationApiError(
        503,
        "CoW Protocol didn't answer. Try again in a moment.",
      );
    }
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    if (res.ok) return body as T;
    const why = (body as { errorType?: string; description?: string })
      ?.description;
    if (res.status === 429)
      throw new IntegrationApiError(
        429,
        'CoW Protocol is busy. Try again in a moment.',
      );
    if (res.status === 400 || res.status === 404 || res.status === 422)
      throw new ToolInputError(
        `CoW Protocol refused it: ${why ?? 'no route for it right now'}.`,
      );
    throw new IntegrationApiError(
      res.status,
      `CoW Protocol refused it: ${why ?? `error ${res.status}`}`,
    );
  }
}
