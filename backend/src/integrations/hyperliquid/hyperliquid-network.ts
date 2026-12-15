import type { Dapp } from '../wallets/dapp.js';

/**
 * Hyperliquid, as makbots uses it: perpetuals on its own chain (HyperCore),
 * reached over its API (api.hyperliquid.xyz). The account is the user's
 * Privy EVM wallet; makbots trades with a key of its own (an "API wallet")
 * that wallet approved, which can trade but not withdraw.
 */

/** Hyperliquid's testnet instead of mainnet (HYPERLIQUID_TESTNET=true). */
export const hyperliquidTestnet = () =>
  process.env.HYPERLIQUID_TESTNET === 'true';

/**
 * How the wallet signs Hyperliquid's account actions (approving the
 * trading key, withdrawals): EIP-712 for Arbitrum's chain id, with no
 * verifying contract. The Privy wallet's policy allows exactly this.
 */
export const HYPERLIQUID_SIGNING = {
  chainId: 42161,
  /** As Hyperliquid's actions carry it (signatureChainId). */
  chainIdHex: '0xa4b1',
  verifyingContract: '0x0000000000000000000000000000000000000000',
} as const;

/** The name makbots' trading key is approved under (one per account: approving again replaces it). */
export const AGENT_NAME = 'makbots';
/** How long the trading key is approved for: Hyperliquid allows 180 days at most. */
export const AGENT_DAYS = 179;
/** A key closer than this to expiring is replaced before it's used. */
export const AGENT_RENEW_MS = 7 * 24 * 60 * 60_000;

/** Smaller deposits aren't worth Circle's fees. */
export const MIN_DEPOSIT_USDC = 1;
/** Hyperliquid refuses orders worth less than this. */
export const MIN_ORDER_USD = 10;

/**
 * Deposits go from the Privy wallet on any network Circle's CCTP reaches
 * (hyperliquid-cctp.ts), Base first; withdrawals go back to any of them.
 */
export const HYPERLIQUID_DAPP: Dapp = {
  name: 'Hyperliquid',
  runs: 'Hyperliquid deposits go',
  networks: {
    altana: [],
    privy: ['base', 'arbitrum', 'optimism', 'ethereum', 'polygon'],
  },
};

/** A market's page on Hyperliquid's app. */
export const tradeLink = (market: string) =>
  `https://app.hyperliquid.xyz/trade/${encodeURIComponent(market)}`;

/** The account's page on Hyperliquid's explorer. */
export const accountLink = (address: string) =>
  `https://app.hyperliquid.xyz/explorer/address/${address}`;
