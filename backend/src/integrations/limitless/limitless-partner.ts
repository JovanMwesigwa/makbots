import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';

const API = 'https://api.limitless.exchange';

/** An order as Limitless takes it, signed by the account's wallet. */
export interface LimitlessOrder {
  salt: number;
  maker: string;
  signer: string;
  taker: string;
  tokenId: string;
  makerAmount: number;
  takerAmount: number;
  expiration: string;
  nonce: number;
  feeRateBps: number;
  side: 0 | 1;
  signatureType: 0;
  price?: number;
  signature: string;
}

/** What an order did: matched or not, and the totals (raw, 6 decimals). */
export interface LimitlessExecution {
  matched: boolean;
  settlementStatus: string;
  reason?: string;
  txHash?: string | null;
  totalsRaw?: {
    contractsGross: string;
    contractsNet: string;
    usdGross: string;
    usdNet: string;
  };
}

/** Limitless's refusal of an order's fee rate: the one it expects. */
export class FeeRateMismatch extends Error {
  constructor(readonly expected: number) {
    super(`Limitless expects a fee rate of ${expected} bps.`);
  }
}

/**
 * Limitless's API as makbots, its partner: its API token (LIMITLESS_API_KEY,
 * LIMITLESS_API_SECRET, with the account_creation and trading scopes)
 * signs each request (HMAC). Makes the user's account (a profile their
 * Privy wallet owns, proven by its signature), finds it again, and places
 * orders the wallet signed on its behalf. Without the token, live bets on
 * Limitless are off. Tests replace it with a fake Limitless.
 */
@Injectable()
export class LimitlessPartner {
  /** Is makbots set up as a Limitless partner (its token in the settings)? */
  get configured(): boolean {
    return Boolean(
      process.env.LIMITLESS_API_KEY && process.env.LIMITLESS_API_SECRET,
    );
  }

  /** The message a wallet signs to prove it owns an account (a new nonce each time). */
  async signingMessage(): Promise<string> {
    const response = await fetch(`${API}/auth/signing-message`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok)
      throw new IntegrationApiError(
        response.status,
        `Limitless didn't answer (${response.status}); try again shortly.`,
      );
    return response.text();
  }

  /** The profile makbots made for this wallet, if it has. */
  async findAccount(account: string): Promise<number | null> {
    const found = await this.request<{
      data?: { profileId: number; account: string }[];
    }>('GET', `/profiles/partner-accounts?account=${account}`);
    const row = found.data?.find(
      (a) => a.account.toLowerCase() === account.toLowerCase(),
    );
    return row?.profileId ?? null;
  }

  /**
   * Makes the wallet's profile: the wallet signed Limitless's message. 409
   * when it has one already (found again by the caller).
   */
  async createAccount(proof: {
    account: string;
    message: string;
    signature: string;
  }): Promise<number | 'exists'> {
    const created = await this.request<{ profileId: number }>(
      'POST',
      '/profiles/partner-accounts',
      { createServerWallet: false },
      {
        'x-account': proof.account,
        'x-signing-message': `0x${Buffer.from(proof.message, 'utf8').toString('hex')}`,
        'x-signature': proof.signature,
      },
    ).catch((error: unknown) => {
      if (error instanceof IntegrationApiError && error.status === 409)
        return 'exists' as const;
      throw error;
    });
    return created === 'exists' ? created : created.profileId;
  }

  /** Places an order the account's wallet signed, on its behalf. */
  async order(body: {
    order: LimitlessOrder;
    profileId: number;
    marketSlug: string;
    orderType: 'FAK' | 'FOK' | 'GTC';
  }): Promise<LimitlessExecution> {
    const answer = await this.request<{ execution: LimitlessExecution }>(
      'POST',
      '/orders',
      {
        order: body.order,
        ownerId: body.profileId,
        onBehalfOf: body.profileId,
        orderType: body.orderType,
        marketSlug: body.marketSlug,
      },
    );
    return answer.execution;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const key = process.env.LIMITLESS_API_KEY;
    const secret = process.env.LIMITLESS_API_SECRET;
    if (!key || !secret)
      throw new ToolInputError(
        "Live bets on Limitless aren't switched on for makbots yet: practice bets work there.",
      );
    const text = body === undefined ? '' : JSON.stringify(body);
    const timestamp = new Date().toISOString();
    const signature = createHmac('sha256', Buffer.from(secret, 'base64'))
      .update(`${timestamp}\n${method}\n${path}\n${text}`)
      .digest('base64');
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body !== undefined && { 'content-type': 'application/json' }),
        'lmts-api-key': key,
        'lmts-timestamp': timestamp,
        'lmts-signature': signature,
        ...headers,
      },
      ...(body !== undefined && { body: text }),
      signal: AbortSignal.timeout(30_000),
    });
    const answer = (await response.json().catch(() => ({}))) as {
      message?: unknown;
      code?: string;
      expectedFeeRateBps?: number;
    };
    if (response.ok) return answer as T;
    if (
      answer.code === 'FEE_RATE_MISMATCH' &&
      typeof answer.expectedFeeRateBps === 'number'
    )
      throw new FeeRateMismatch(answer.expectedFeeRateBps);
    const said = (
      Array.isArray(answer.message)
        ? answer.message.join('; ')
        : typeof answer.message === 'string'
          ? answer.message
          : ''
    ).slice(0, 300);
    if (response.status === 429)
      throw new IntegrationApiError(
        429,
        'Limitless is answering too many requests right now; try again shortly.',
      );
    if (response.status === 401 || response.status === 403)
      throw new IntegrationApiError(
        response.status,
        `Limitless refused makbots' partner access${said ? `: ${said}` : ''}.`,
      );
    if (response.status >= 500)
      throw new IntegrationApiError(
        response.status,
        `Limitless didn't answer (${response.status}); try again shortly.`,
      );
    throw new IntegrationApiError(
      response.status,
      `Limitless refused${said ? `: ${said}` : ` (${response.status})`}.`,
    );
  }
}
