import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { RELAY_API } from './relay-network.js';

/** A transaction Relay hands back to send, unsigned. */
export interface RelayTx {
  to: string;
  data: string;
  value?: string;
  chainId: number;
}

/** A step of a quote: an approval, or the deposit. */
export interface RelayStep {
  id: string;
  kind?: string;
  data?: RelayTx;
  /** Older answers put the transaction in items (kept for both). */
  items?: { data: RelayTx }[];
}

type Usd = { usd?: string | null } | null | undefined;

/** A quote: its id (to follow it), the steps to send, the fees, and what arrives. */
export interface RelayQuote {
  requestId: string;
  steps: RelayStep[];
  fees?: Record<string, Usd>;
  originGas?: Usd;
  details: {
    currencyOut: { amount: string; minimumAmount?: string };
    timeEstimate?: number;
  };
}

export interface RelayQuoteBody {
  user: string;
  recipient: string;
  originChainId: number;
  destinationChainId: number;
  originCurrency: string;
  destinationCurrency: string;
  amount: string;
  tradeType: 'EXACT_INPUT';
  slippageTolerance: string;
}

/** Relay's fees in USD for these quotes together, e.g. "$0.04"; none when it doesn't say. */
export function feesOf(...quotes: RelayQuote[]): string | undefined {
  const parts = quotes.flatMap((q) => [
    ...Object.values(q.fees ?? {}),
    q.originGas,
  ]);
  let total = 0;
  let any = false;
  for (const f of parts) {
    const usd = Number(f?.usd);
    // Only what's charged: Relay also lists amounts in the user's favour
    // (a sponsored fee, a better price), as negatives.
    if (f?.usd != null && Number.isFinite(usd) && usd > 0) {
      total += usd;
      any = true;
    }
  }
  // Under a cent: two significant digits ("$0.001"), else cents.
  return any
    ? `$${total < 0.01 ? Number(total.toPrecision(2)) : total.toFixed(2)}`
    : undefined;
}

/** Where a bridge is: waiting for the deposit, being filled, arrived, or refunded. */
export interface RelayStatus {
  status:
    | 'waiting'
    | 'depositing'
    | 'pending'
    | 'submitted'
    | 'success'
    | 'failure'
    | 'refund';
  /** The transactions that paid it out, on the chain it arrives on. */
  txHashes?: string[];
}

/**
 * Relay's API (relay.link): quotes, made with makbots' API key
 * (RELAY_API_KEY, from Relay's dashboard), and where a bridge is, which
 * needs none.
 */
@Injectable()
export class RelayApi {
  configured(): boolean {
    return !!process.env.RELAY_API_KEY;
  }

  quote(body: RelayQuoteBody): Promise<RelayQuote> {
    return this.call<RelayQuote>('/quote/v3', {
      method: 'POST',
      body,
      key: process.env.RELAY_API_KEY,
    });
  }

  status(requestId: string): Promise<RelayStatus> {
    return this.call<RelayStatus>(
      `/intents/status/v3?requestId=${encodeURIComponent(requestId)}`,
    );
  }

  private async call<T>(
    path: string,
    opts: { method?: 'GET' | 'POST'; body?: unknown; key?: string } = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${RELAY_API}${path}`, {
        method: opts.method ?? 'GET',
        headers: {
          'content-type': 'application/json',
          ...(opts.key && { 'x-api-key': opts.key }),
        },
        ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new IntegrationApiError(
        503,
        "Relay didn't answer. Try again in a moment.",
      );
    }
    const body = (await res.json().catch(() => ({}))) as T & {
      message?: string;
      errorCode?: string;
    };
    if (res.ok) return body;
    if (res.status === 401 || res.status === 403)
      throw new IntegrationApiError(503, "Relay isn't available right now.");
    if (res.status === 400 || res.status === 422)
      throw new ToolInputError(
        `Relay can't bridge that: ${body.message ?? 'no route for it right now'}.`,
      );
    throw new IntegrationApiError(
      res.status,
      `Relay refused it: ${body.message ?? `error ${res.status}`}`,
    );
  }
}
