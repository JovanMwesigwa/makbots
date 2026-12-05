import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { TEXTILE_API } from './textile-network.js';

/** A transaction Textile hands back to send, unsigned. */
export interface TextileTx {
  to: string;
  data: string;
  value: string;
  chainId: number;
}

/** A price: what's sold (fee included) and bought, in atomic units. */
export interface TextilePrice {
  sellAmount: string;
  buyAmount: string;
  feeAmount: string;
  /** What leaves the wallet: the sale and the fee. */
  takerPays: string;
}

/** Nothing to quote: why, and how much there is. */
export interface TextileNoQuote {
  status: 'no_quote';
  reason?: string;
  availableSellAmount?: string;
  retryAfterMs?: number;
}

/** A firm quote, bound to the wallet: the signed orders and the calls that settle them. */
export interface TextileFirm {
  status: 'quoted';
  rfqId: string;
  claimToken: string;
  quote: TextilePrice & {
    expiresAt: string;
    reactor: string;
    spender?: string;
    taker: string;
  };
  transactions: { approval: TextileTx; swap?: TextileTx };
}

/** For every pair on a chain: the least and most it sells. */
export interface TextilePair {
  sellToken: string;
  buyToken: string;
  sellDecimals: number;
  buyDecimals: number;
  minSellAmount: string;
  maxSellAmount: string;
}

interface Body {
  chainId: number;
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  taker?: string;
}

/**
 * Textile FX's RFQ API: a price from the makers' published levels
 * (preview), a firm quote they sign for the wallet (request), and telling
 * Textile the transaction that settled it (submit). Firm quotes go through
 * the partner API key of the network's kind: TEXTILE_API_KEY (tx_live_,
 * mainnets) or TEXTILE_TEST_API_KEY (tx_test_, testnets).
 */
@Injectable()
export class TextileApi {
  /** Whether firm quotes can be had on mainnets, or testnets. */
  configured(mainnet: boolean): boolean {
    return !!this.key(mainnet);
  }

  async pairs(chainId: number): Promise<TextilePair[]> {
    const body = await this.call<{ data: { pairs: TextilePair[] } }>(
      `/rfq/levels?chainId=${chainId}`,
    );
    return body.data.pairs;
  }

  async preview(body: Body): Promise<TextilePrice | TextileNoQuote> {
    const res = await this.call<{
      data: (TextilePrice & { status: 'preview' }) | TextileNoQuote;
    }>('/rfq/preview', { method: 'POST', body });
    return res.data;
  }

  async request(
    mainnet: boolean,
    body: Body & { taker: string },
  ): Promise<TextileFirm | TextileNoQuote> {
    const res = await this.call<{ data: TextileFirm | TextileNoQuote }>(
      '/rfq/request',
      { method: 'POST', body, key: this.key(mainnet), timeout: 75_000 },
    );
    return res.data;
  }

  /** Tells Textile the transaction that settled a quote. */
  async submit(
    mainnet: boolean,
    rfqId: string,
    claimToken: string,
    txHash: string,
  ): Promise<void> {
    await this.call(`/rfq/${encodeURIComponent(rfqId)}/submit`, {
      method: 'POST',
      body: { txHash },
      key: this.key(mainnet),
      claim: claimToken,
    });
  }

  private key(mainnet: boolean): string | undefined {
    return (
      (mainnet
        ? process.env.TEXTILE_API_KEY
        : process.env.TEXTILE_TEST_API_KEY) || undefined
    );
  }

  private async call<T>(
    path: string,
    opts: {
      method?: 'GET' | 'POST';
      body?: unknown;
      key?: string;
      claim?: string;
      timeout?: number;
    } = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${TEXTILE_API}${path}`, {
        method: opts.method ?? 'GET',
        headers: {
          'content-type': 'application/json',
          ...(opts.key && { authorization: `Bearer ${opts.key}` }),
          ...(opts.claim && { 'x-rfq-claim': opts.claim }),
        },
        ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
        signal: AbortSignal.timeout(opts.timeout ?? 20_000),
      });
    } catch {
      throw new IntegrationApiError(
        503,
        "Textile didn't answer. Try again in a moment.",
      );
    }
    const body = (await res.json().catch(() => ({}))) as T & {
      error?: {
        message?: string;
        details?: { reason?: string; required?: string; available?: string };
      };
    };
    if (res.ok) return body;
    const reason = body.error?.details?.reason;
    if (reason === 'corridor_unavailable')
      throw new ToolInputError("Textile doesn't trade that pair there.");
    if (reason === 'insufficient_funds')
      throw new ToolInputError("The wallet doesn't hold enough to sell that.");
    throw new IntegrationApiError(
      res.status,
      `Textile refused it: ${body.error?.message ?? `error ${res.status}`}`,
    );
  }
}
