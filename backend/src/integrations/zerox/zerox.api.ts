import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { ZEROX_API } from './zerox-network.js';

/** A fee 0x lists: how much, of which token. */
export interface ZeroXFee {
  amount: string;
  token: string;
  type: string;
}

type Taxes = { buyTaxBps: string | null; sellTaxBps: string | null };

/**
 * 0x's price for a swap (AllowanceHolder). With no liquidity it says only
 * that. A firm quote also has the transaction to send.
 */
export interface ZeroXQuote {
  liquidityAvailable: boolean;
  buyAmount?: string;
  /** The least the swap gets on-chain, at the slippage asked: it fails under it. */
  minBuyAmount?: string;
  sellAmount?: string;
  /** Gas units, roughly. */
  gas?: string | null;
  issues?: {
    allowance: { actual: string; spender: string } | null;
    balance: { token: string; actual: string; expected: string } | null;
    simulationIncomplete?: boolean;
  };
  fees?: {
    integratorFee: ZeroXFee | null;
    zeroExFee: ZeroXFee | null;
    gasFee: ZeroXFee | null;
  };
  tokenMetadata?: { buyToken: Taxes; sellToken: Taxes };
  transaction?: {
    to: string;
    data: string;
    gas?: string | null;
    gasPrice?: string;
    value: string;
  };
}

export interface ZeroXAsk {
  chainId: number;
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  taker: string;
  slippageBps: number;
}

/**
 * 0x's Swap API (0x.org): indicative prices, and firm quotes with the
 * transaction to send, through AllowanceHolder. Made with makbots' API key
 * (ZEROX_API_KEY, from 0x's dashboard), which 0x requires.
 */
@Injectable()
export class ZeroXApi {
  configured(): boolean {
    return !!process.env.ZEROX_API_KEY;
  }

  /** What the swap would get now, without the transaction. */
  price(ask: ZeroXAsk): Promise<ZeroXQuote> {
    return this.call('/swap/allowance-holder/price', ask);
  }

  /** The swap to send now. */
  quote(ask: ZeroXAsk): Promise<ZeroXQuote> {
    return this.call('/swap/allowance-holder/quote', ask);
  }

  private async call(path: string, ask: ZeroXAsk): Promise<ZeroXQuote> {
    const query = new URLSearchParams({
      chainId: String(ask.chainId),
      sellToken: ask.sellToken,
      buyToken: ask.buyToken,
      sellAmount: ask.sellAmount,
      taker: ask.taker,
      slippageBps: String(ask.slippageBps),
    });
    let res: Response;
    try {
      res = await fetch(`${ZEROX_API}${path}?${query}`, {
        headers: {
          '0x-api-key': process.env.ZEROX_API_KEY ?? '',
          '0x-version': 'v2',
        },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new IntegrationApiError(
        503,
        "0x didn't answer. Try again in a moment.",
      );
    }
    const body = (await res.json().catch(() => ({}))) as ZeroXQuote & {
      name?: string;
      message?: string;
    };
    if (res.ok) return body;
    if (res.status === 401 || res.status === 403)
      throw new IntegrationApiError(
        503,
        "0x swaps aren't available right now.",
      );
    if (res.status === 429)
      throw new IntegrationApiError(429, '0x is busy. Try again in a moment.');
    if (res.status === 400 || res.status === 422)
      throw new ToolInputError(
        `0x can't swap that: ${body.message ?? body.name ?? 'no route for it right now'}.`,
      );
    throw new IntegrationApiError(
      res.status,
      `0x refused it: ${body.message ?? `error ${res.status}`}`,
    );
  }
}
