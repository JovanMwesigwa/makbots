/** A network the Privy wallet can use. */
export interface WalletNetwork {
  /** Privy's name for it (balances), and how agents name it. */
  key:
    'ethereum' | 'base' | 'arbitrum' | 'optimism' | 'polygon' | 'base_sepolia';
  /** As people read it. */
  name: string;
  chainId: number;
  /** Its coin, which pays the network fee: its symbol, and Privy's asset name for it. */
  native: { symbol: 'ETH' | 'POL'; asset: 'eth' | 'pol' };
  /** USDC's contract on it (6 decimals). */
  usdc: `0x${string}`;
  /** Where a transaction can be looked at: `${explorer}/tx/${hash}`. */
  explorer: string;
  /** A public node, for reading the chain and running calls without sending them (EvmChains). */
  rpc: string;
  /** Its coin wrapped as a token (WETH, WPOL), for swaps. */
  wrapped: { symbol: string; address: `0x${string}`; decimals: 18 };
  /** Free test money: not real. */
  testnet?: boolean;
}

const ETH = { symbol: 'ETH', asset: 'eth' } as const;

/** The networks the wallet uses: the same address on each. */
export const WALLET_NETWORKS: readonly WalletNetwork[] = [
  {
    key: 'ethereum',
    name: 'Ethereum',
    chainId: 1,
    native: ETH,
    usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    explorer: 'https://etherscan.io',
    rpc: 'https://ethereum-rpc.publicnode.com',
    wrapped: {
      symbol: 'WETH',
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      decimals: 18,
    },
  },
  {
    key: 'base',
    name: 'Base',
    chainId: 8453,
    native: ETH,
    usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    explorer: 'https://basescan.org',
    rpc: 'https://base-rpc.publicnode.com',
    wrapped: {
      symbol: 'WETH',
      address: '0x4200000000000000000000000000000000000006',
      decimals: 18,
    },
  },
  {
    key: 'arbitrum',
    name: 'Arbitrum',
    chainId: 42161,
    native: ETH,
    usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    explorer: 'https://arbiscan.io',
    rpc: 'https://arbitrum-one-rpc.publicnode.com',
    wrapped: {
      symbol: 'WETH',
      address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
      decimals: 18,
    },
  },
  {
    key: 'optimism',
    name: 'Optimism',
    chainId: 10,
    native: ETH,
    usdc: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
    explorer: 'https://optimistic.etherscan.io',
    rpc: 'https://optimism-rpc.publicnode.com',
    wrapped: {
      symbol: 'WETH',
      address: '0x4200000000000000000000000000000000000006',
      decimals: 18,
    },
  },
  {
    key: 'polygon',
    name: 'Polygon',
    chainId: 137,
    native: { symbol: 'POL', asset: 'pol' },
    usdc: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
    explorer: 'https://polygonscan.com',
    rpc: 'https://polygon-bor-rpc.publicnode.com',
    wrapped: {
      symbol: 'WPOL',
      address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
      decimals: 18,
    },
  },
  {
    key: 'base_sepolia',
    name: 'Base Sepolia (test network)',
    chainId: 84532,
    native: ETH,
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    explorer: 'https://sepolia.basescan.org',
    rpc: 'https://base-sepolia-rpc.publicnode.com',
    wrapped: {
      symbol: 'WETH',
      address: '0x4200000000000000000000000000000000000006',
      decimals: 18,
    },
    testnet: true,
  },
];

export const WALLET_NETWORK_KEYS = WALLET_NETWORKS.map((n) => n.key);

export function walletNetworkNamed(key: string): WalletNetwork | undefined {
  return WALLET_NETWORKS.find((n) => n.key === key);
}

/** Solana: the wallet's second address (its own Privy wallet), sent from with Privy's transfer action. */
export const SOLANA = {
  key: 'solana',
  name: 'Solana',
  native: { symbol: 'SOL', asset: 'sol', decimals: 9 },
  explorer: 'https://solscan.io',
} as const;

/** Every network an agent can name: the EVM ones, then Solana. */
export type WalletNetworkKey = WalletNetwork['key'] | typeof SOLANA.key;
export const ALL_NETWORK_KEYS: WalletNetworkKey[] = [
  ...WALLET_NETWORK_KEYS,
  SOLANA.key,
];

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isSolanaAddress = (to: string) => SOLANA_ADDRESS.test(to);

/** Sui and Tron: the wallet has an address on each to receive on; nothing is sent from them yet. */
export const RECEIVE_ONLY = [
  { key: 'sui', name: 'Sui', native: 'SUI' },
  { key: 'tron', name: 'Tron', native: 'TRX' },
] as const;

/** Every network the wallet takes deposits on. */
export const DEPOSIT_NETWORK_KEYS = [
  ...ALL_NETWORK_KEYS,
  ...RECEIVE_ONLY.map((n) => n.key),
];
export type DepositNetworkKey = (typeof DEPOSIT_NETWORK_KEYS)[number];

/** USDC on Solana (its mint). */
export const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/**
 * A network as the chat's cards show it (the deposit and payment cards):
 * `family` picks its logo (Base Sepolia shows Base's).
 */
export function cardNetwork(key: DepositNetworkKey) {
  const evm = walletNetworkNamed(key);
  if (evm)
    return {
      key,
      name: evm.name,
      family: key === 'base_sepolia' ? 'base' : key,
      mainnet: !evm.testnet,
    };
  const other =
    key === SOLANA.key ? SOLANA : RECEIVE_ONLY.find((n) => n.key === key)!;
  return { key, name: other.name, family: key, mainnet: true };
}

/** Where to get test money on the test network. */
export const TEST_FUNDS =
  'Free test USDC: https://faucet.circle.com (choose Base Sepolia). Free test ETH: https://portal.cdp.coinbase.com/products/faucet';
