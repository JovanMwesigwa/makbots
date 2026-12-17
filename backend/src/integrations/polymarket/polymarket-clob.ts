import { Injectable } from '@nestjs/common';
import {
  AssetType,
  createSecureClient,
  OrderSide,
  type Signer,
  type TypedDataPayload,
} from '@polymarket/client';
import { fetchBalanceAllowance } from '@polymarket/client/actions';
import { builderApiKey } from '@polymarket/client/node';
import { ToolInputError } from '../integration-tools.js';

/** The Builder API key the user made on polymarket.com (Settings → Builders). */
export interface BuilderCreds {
  key: string;
  secret: string;
  passphrase: string;
}

/** What signs for the user's Polymarket account: their Privy wallet, typed data only. */
export interface TypedDataSigner {
  address: string;
  signTypedData(typed: {
    domain: Record<string, unknown>;
    types: Record<string, readonly { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<`0x${string}`>;
}

/** An order that went through: what it bought or sold, for how much. */
export interface LiveFill {
  shares: number;
  usd: number;
}

/** A signed-in Polymarket account, from its Deposit Wallet. */
export interface LiveAccount {
  /** The Deposit Wallet: holds the money (pUSD) and the shares. */
  wallet: string;
  /** Its trading credentials, to keep (encrypted) and sign in with again. */
  credentials: object;
  /** Lets the exchanges move its pUSD and shares (gasless; nothing if already done). */
  setupApprovals(): Promise<void>;
  /** Its pUSD, in USD. */
  balanceUsd(): Promise<number>;
  /** A market buy of `usd` (fees included) at `maxPrice` a share at most. */
  buy(order: {
    assetId: string;
    usd: number;
    maxPrice: number;
  }): Promise<LiveFill>;
  /** A market sale of `shares` at `minPrice` a share at least. */
  sell(order: {
    assetId: string;
    shares: number;
    minPrice: number;
  }): Promise<LiveFill>;
  /** Redeems a decided market's winning shares for pUSD (gasless): the transaction's hash. */
  redeem(marketId: string): Promise<string | null>;
}

const GEOBLOCK = 'https://polymarket.com/api/geoblock';
const BRIDGE = 'https://bridge.polymarket.com';

/** bigints as strings, for Privy's JSON (the SDK's own Privy adapter does the same). */
function jsonSafe<T>(value: T): T {
  if (typeof value === 'bigint') return value.toString() as T;
  if (Array.isArray(value)) return value.map(jsonSafe) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, jsonSafe(v)]),
    ) as T;
  return value;
}

/**
 * The SDK's signer over the user's Privy wallet: it signs typed data only
 * (sign-in, orders, the Deposit Wallet's batches). A Deposit Wallet's
 * transactions go through Polymarket's relayer, gasless, so nothing is
 * sent from the wallet itself, and no raw message is signed.
 */
function sdkSigner(signer: TypedDataSigner): Signer {
  return {
    getAddress: () => Promise.resolve(signer.address as `0x${string}`),
    signTypedData: async (payload: TypedDataPayload) =>
      signer.signTypedData({
        domain: jsonSafe(payload.domain) as Record<string, unknown>,
        types: payload.types as Record<
          string,
          readonly { name: string; type: string }[]
        >,
        primaryType: payload.primaryType,
        message: jsonSafe(payload.message),
      }),
    signMessage: () =>
      Promise.reject(
        new Error('makbots signs no raw messages for Polymarket.'),
      ),
    sendTransaction: () =>
      Promise.reject(
        new Error(
          "makbots sends Polymarket's transactions through its relayer, not from the wallet.",
        ),
      ),
  } as unknown as Signer;
}

/**
 * An amount the order book answered: dollars or shares as decimals. Read
 * defensively: if it looks like base units (6 decimals) for what was
 * asked, it's scaled down.
 */
const amountOf = (text: string, expected: number) => {
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return expected > 0 && n > expected * 1000 ? n / 1e6 : n;
};

/** Polymarket's refusal, in words for the agent. */
function refusal(error: unknown): Error {
  const text = error instanceof Error ? error.message : String(error);
  if (/insufficient.?balance|not enough balance|allowance/i.test(text))
    return new ToolInputError(
      "The Polymarket account doesn't hold enough pUSD for that. The user can add funds (prediction_deposit).",
    );
  if (/restricted|geoblock|region|not available in your/i.test(text))
    return new ToolInputError(
      "Polymarket doesn't take orders from where makbots' server is.",
    );
  if (/builder|api key|unauthori[sz]ed|401|403/i.test(text))
    return new ToolInputError(
      'Polymarket refused the Builder API key. The user can check it, or make a new one on polymarket.com (Settings → Builders), and enter it again in Apps → Polymarket.',
    );
  return new ToolInputError(`Polymarket refused: ${text.slice(0, 300)}`);
}

/**
 * Polymarket's trading APIs, through its SDK (@polymarket/client): the
 * one place makbots talks to them, so tests replace it. Reads (markets,
 * books, prices) stay in polymarket.api.ts.
 */
@Injectable()
export class PolymarketClob {
  /**
   * Signs in as the user's Deposit Wallet, making it first (gasless, with
   * their Builder key) if it doesn't exist yet. `saved` reuses what an
   * earlier sign-in kept, so no new signature is needed.
   */
  async open(
    signer: TypedDataSigner,
    builder: BuilderCreds,
    saved?: { wallet: string; credentials?: object },
  ): Promise<LiveAccount> {
    const client = await createSecureClient({
      signer: sdkSigner(signer),
      apiKey: builderApiKey(builder),
      ...(saved && {
        wallet: saved.wallet,
        ...(saved.credentials && {
          credentials: saved.credentials as never,
        }),
      }),
    }).catch((error: unknown) => {
      throw refusal(error);
    });
    return {
      wallet: client.account.wallet,
      credentials: client.credentials as object,
      setupApprovals: () =>
        client.setupTradingApprovals().catch((error: unknown) => {
          throw refusal(error);
        }),
      balanceUsd: async () => {
        const { balance } = await fetchBalanceAllowance(client, {
          assetType: AssetType.COLLATERAL,
        });
        return Number(balance) / 1e6;
      },
      buy: async ({ assetId, usd, maxPrice }) => {
        const placed = await client
          .placeMarketOrder({
            assetId,
            side: OrderSide.BUY,
            amount: usd,
            maxSpend: usd,
            maxPrice,
          })
          .catch((error: unknown) => {
            throw refusal(error);
          });
        if (!placed.ok) throw refusal(new Error(placed.message));
        return {
          usd: amountOf(placed.makingAmount, usd),
          shares: amountOf(placed.takingAmount, usd / Math.max(maxPrice, 0.01)),
        };
      },
      sell: async ({ assetId, shares, minPrice }) => {
        const placed = await client
          .placeMarketOrder({
            assetId,
            side: OrderSide.SELL,
            shares,
            minPrice,
          })
          .catch((error: unknown) => {
            throw refusal(error);
          });
        if (!placed.ok) throw refusal(new Error(placed.message));
        return {
          shares: amountOf(placed.makingAmount, shares),
          usd: amountOf(placed.takingAmount, shares),
        };
      },
      redeem: async (marketId) => {
        const handle = await client
          .redeemPositions({ marketId })
          .catch((error: unknown) => {
            throw refusal(error);
          });
        const outcome = await handle.wait();
        return outcome.transactionHash ?? handle.transactionHash ?? null;
      },
    };
  }

  /** Whether Polymarket takes orders from makbots' server (it refuses some countries). */
  async geoblock(): Promise<{ blocked: boolean; country?: string }> {
    const response = await fetch(GEOBLOCK, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
      throw new Error(`Polymarket's region check answered ${response.status}.`);
    const body = (await response.json()) as {
      blocked?: boolean;
      country?: string;
    };
    return { blocked: body.blocked === true, country: body.country };
  }

  /**
   * Polymarket's bridge address for deposits to a wallet, on EVM networks
   * (Base, Arbitrum, Polygon…): what arrives there is credited to it as
   * pUSD, in a few minutes.
   */
  async bridgeAddress(wallet: string): Promise<string> {
    const response = await fetch(`${BRIDGE}/deposit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address: wallet }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      address?: { evm?: string };
      error?: string;
    };
    if (!response.ok || !body.address?.evm)
      throw new Error(
        `Polymarket's bridge gave no deposit address (${body.error ?? response.status}).`,
      );
    return body.address.evm;
  }
}
