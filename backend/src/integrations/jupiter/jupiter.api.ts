import { Injectable } from '@nestjs/common';
import { IntegrationApiError } from '../integration-tools.js';

/** Jupiter's API (developers.jup.ag): Swap V2 and Tokens V2. */
export const JUPITER_API = 'https://api.jup.ag';

/** A token as Jupiter's Tokens API describes it (GET /tokens/v2/search). */
export interface JupiterToken {
  /** Its mint address. */
  id: string;
  name: string;
  symbol: string;
  decimals: number;
  isVerified?: boolean;
  organicScore?: number;
  usdPrice?: number;
  liquidity?: number;
  /** Only there when Jupiter flags it. */
  audit?: { isSus?: boolean };
  tags?: string[];
}

/** GET /swap/v2/order: a price, and (with a taker) the transaction to sign. */
export interface JupiterOrderParams {
  inputMint: string;
  outputMint: string;
  /** In the input token's base units. */
  amount: string;
  /** The wallet swapping: without it, a price only. */
  taker?: string;
  /** Leave out for Jupiter's own estimate (all its routers compete). */
  slippageBps?: number;
}

export interface JupiterOrder {
  inAmount: string;
  outAmount: string;
  /** The least the swap gives, after slippage: enforced by the transaction. */
  otherAmountThreshold: string;
  slippageBps?: number;
  /** In percentage points (-0.1 is -0.1%). */
  priceImpact?: number;
  inUsdValue?: number;
  outUsdValue?: number;
  feeBps?: number;
  feeMint?: string;
  signatureFeeLamports?: number;
  prioritizationFeeLamports?: number;
  rentFeeLamports?: number;
  gasless?: boolean;
  router?: string;
  /** Base64, to sign: null without a taker, "" when it couldn't be built (errorCode says why). */
  transaction?: string | null;
  requestId: string;
  errorCode?: number;
  errorMessage?: string;
}

/** POST /swap/v2/execute: Jupiter sends the signed transaction and follows it. */
export interface JupiterExecution {
  status: 'Success' | 'Failed';
  signature?: string;
  code: number;
  totalInputAmount?: string;
  totalOutputAmount?: string;
  error?: string;
}

/**
 * Jupiter's API, with makbots' key when there is one (JUPITER_API_KEY, free
 * at developers.jup.ag/portal): without, it works at Jupiter's keyless
 * rate. Calls are spaced to stay within the rate (JUPITER_RPS, else 1 with a
 * key and 0.5 without); /execute has its own, larger allowance.
 */
@Injectable()
export class JupiterApi {
  private next = 0;

  /** Tokens by name, symbol or mint (up to 100 mints, comma-separated). */
  search(query: string): Promise<JupiterToken[]> {
    return this.get<JupiterToken[]>('/tokens/v2/search', { query });
  }

  order(params: JupiterOrderParams): Promise<JupiterOrder> {
    return this.get<JupiterOrder>('/swap/v2/order', {
      inputMint: params.inputMint,
      outputMint: params.outputMint,
      amount: params.amount,
      ...(params.taker && { taker: params.taker }),
      ...(params.slippageBps !== undefined && {
        slippageBps: String(params.slippageBps),
      }),
    });
  }

  execute(signedTransaction: string, requestId: string) {
    return this.call<JupiterExecution>(
      '/swap/v2/execute',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signedTransaction, requestId }),
      },
      false,
    );
  }

  private get<T>(path: string, query: Record<string, string>) {
    return this.call<T>(`${path}?${new URLSearchParams(query)}`, {}, true);
  }

  private async call<T>(
    path: string,
    init: RequestInit,
    paced: boolean,
  ): Promise<T> {
    if (paced) await this.turn();
    const key = process.env.JUPITER_API_KEY;
    let response: Response;
    try {
      response = await globalThis.fetch(`${JUPITER_API}${path}`, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          ...(key && { 'x-api-key': key }),
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new IntegrationApiError(
        503,
        "Jupiter didn't answer. Try again in a moment.",
      );
    }
    const body = (await response.json().catch(() => ({}))) as {
      error?: unknown;
      message?: unknown;
    };
    if (response.ok) return body as T;
    if (response.status === 429)
      throw new IntegrationApiError(
        429,
        'Jupiter is busy right now (too many requests). Try again in a few seconds.',
      );
    const text =
      typeof body.error === 'string'
        ? body.error
        : typeof body.message === 'string'
          ? body.message
          : response.statusText;
    if (response.status < 500)
      throw new IntegrationApiError(response.status, `Jupiter: ${text}`);
    throw new IntegrationApiError(
      503,
      `Jupiter had a problem (${response.status}). Try again in a moment.`,
    );
  }

  /** Waits for this call's turn, so calls keep to Jupiter's rate. */
  private async turn() {
    const rps =
      Number(process.env.JUPITER_RPS) ||
      (process.env.JUPITER_API_KEY ? 1 : 0.5);
    const gap = 1000 / rps;
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}
