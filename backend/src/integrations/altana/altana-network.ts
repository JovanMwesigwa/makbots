import {
  BASE_SEPOLIA,
  BNB,
  BNB_TESTNET,
  CELO,
  CELO_SEPOLIA,
  ETHEREUM,
  type NetworkConfig,
} from '@altananetwork/sdk';
import type { Address } from 'viem';

/** A token agents may send, on one chain. */
export interface Token {
  symbol: string;
  address: Address;
  decimals: number;
}

/** The chains, each with a test network, a main one, or both. */
export const CHAIN_FAMILIES = [
  { key: 'celo', name: 'Celo' },
  { key: 'bnb', name: 'BNB Chain' },
  { key: 'base', name: 'Base' },
  { key: 'ethereum', name: 'Ethereum' },
] as const;

/**
 * Chains Altana doesn't run on yet: shown as coming soon, never turned on.
 * ALTANA_SOON_CHAINS (comma-separated chain keys, e.g. "base") overrides it;
 * empty turns them all on.
 */
const soonFamilies = () =>
  (process.env.ALTANA_SOON_CHAINS ?? 'base')
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);

/** Whether agents can use a network yet (its chain isn't coming soon). */
export const isAvailable = (chain: { family: string }) =>
  !soonFamilies().includes(chain.family);
export type ChainFamily = (typeof CHAIN_FAMILIES)[number]['key'];

/** One network an Altana wallet runs on: a chain's testnet or mainnet. */
export interface AltanaChainInfo {
  /** As the app and agents name it. */
  key:
    | 'celo_sepolia'
    | 'celo'
    | 'bnb_testnet'
    | 'bnb'
    | 'base_sepolia'
    | 'ethereum';
  family: ChainFamily;
  /** Real money: a main network, not a test one. */
  mainnet: boolean;
  name: string;
  chainId: number;
  sdk: NetworkConfig;
  /** The network's own coin (CELO, ETH, BNB): its fees are paid in it, and it can be sent like a token. */
  native: { symbol: string; decimals: number };
  /** The built-in tokens: USDC and USDT where they exist. */
  tokens: Partial<Record<BuiltinAsset, Token>>;
  explorer: string;
  /** Where to get free test tokens (test networks). */
  testFunds?: string;
}

export const BUILTIN_ASSETS = ['USDC', 'USDT'] as const;
export type BuiltinAsset = (typeof BUILTIN_ASSETS)[number];

/**
 * Every network an Altana wallet can be on. A passkey wallet works only on
 * the networks it was made with (its setup can't be redone later), so
 * wallets are made on all of them; setting up is free, nothing happens
 * on-chain until the first payment. The user chooses which their agents use.
 * Token addresses checked on each chain (symbol and decimals). Base has no
 * mainnet on Altana yet, Ethereum no testnet.
 */
export const ALTANA_CHAINS: readonly AltanaChainInfo[] = [
  {
    key: 'celo_sepolia',
    family: 'celo',
    mainnet: false,
    name: 'Celo Sepolia',
    chainId: 11142220,
    sdk: CELO_SEPOLIA,
    native: { symbol: 'CELO', decimals: 18 },
    tokens: {
      USDC: {
        symbol: 'USDC',
        address: '0x01C5C0122039549AD1493B8220cABEdD739BC44E',
        decimals: 6,
      },
      USDT: {
        symbol: 'USDT',
        address: '0xd077A400968890Eacc75cdc901F0356c943e4fDb',
        decimals: 6,
      },
    },
    explorer: 'https://sepolia.celoscan.io',
    testFunds:
      'Test USDC: https://faucet.circle.com (Celo Sepolia). Test CELO: https://faucet.celo.org/celo-sepolia',
  },
  {
    key: 'celo',
    family: 'celo',
    mainnet: true,
    name: 'Celo',
    chainId: 42220,
    sdk: CELO,
    native: { symbol: 'CELO', decimals: 18 },
    tokens: {
      USDC: {
        symbol: 'USDC',
        address: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C',
        decimals: 6,
      },
      USDT: {
        symbol: 'USDT',
        address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
        decimals: 6,
      },
    },
    explorer: 'https://celoscan.io',
  },
  {
    key: 'bnb_testnet',
    family: 'bnb',
    mainnet: false,
    name: 'BNB Smart Chain testnet',
    chainId: 97,
    sdk: BNB_TESTNET,
    native: { symbol: 'tBNB', decimals: 18 },
    tokens: {
      // The BNB testnet faucet's tokens.
      USDC: {
        symbol: 'USDC',
        address: '0x64544969ed7EBf5f083679233325356EbE738930',
        decimals: 18,
      },
      USDT: {
        symbol: 'USDT',
        address: '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd',
        decimals: 18,
      },
    },
    explorer: 'https://testnet.bscscan.com',
    testFunds:
      'Test tBNB, USDC and USDT: https://testnet.bnbchain.org/faucet-smart',
  },
  {
    key: 'bnb',
    family: 'bnb',
    mainnet: true,
    name: 'BNB Smart Chain',
    chainId: 56,
    sdk: BNB,
    native: { symbol: 'BNB', decimals: 18 },
    tokens: {
      USDC: {
        symbol: 'USDC',
        address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
        decimals: 18,
      },
      USDT: {
        symbol: 'USDT',
        address: '0x55d398326f99059fF775485246999027B3197955',
        decimals: 18,
      },
    },
    explorer: 'https://bscscan.com',
  },
  {
    key: 'base_sepolia',
    family: 'base',
    mainnet: false,
    name: 'Base Sepolia',
    chainId: 84532,
    sdk: BASE_SEPOLIA,
    native: { symbol: 'ETH', decimals: 18 },
    tokens: {
      USDC: {
        symbol: 'USDC',
        address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
        decimals: 6,
      },
    },
    explorer: 'https://sepolia.basescan.org',
    testFunds:
      'Test USDC: https://faucet.circle.com (Base Sepolia). Test ETH: https://portal.cdp.coinbase.com/products/faucet',
  },
  {
    key: 'ethereum',
    family: 'ethereum',
    mainnet: true,
    name: 'Ethereum',
    chainId: 1,
    sdk: ETHEREUM,
    native: { symbol: 'ETH', decimals: 18 },
    tokens: {
      USDC: {
        symbol: 'USDC',
        address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        decimals: 6,
      },
      USDT: {
        symbol: 'USDT',
        address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        decimals: 6,
      },
    },
    explorer: 'https://etherscan.io',
  },
];

export const CHAIN_KEYS = ALTANA_CHAINS.map((c) => c.key);

export const chainNamed = (key: string) =>
  ALTANA_CHAINS.find((c) => c.key === key);

export const chainWithId = (chainId: number) =>
  ALTANA_CHAINS.find((c) => c.chainId === chainId);

/** The main networks: what a new wallet's agents start on (minus any coming soon). */
export const MAIN_CHAINS = ALTANA_CHAINS.filter((c) => c.mainnet).map(
  (c) => c.key,
);

/** Wallets made before there were several chains were made on Celo only. */
export const FIRST_CHAINS: AltanaChainInfo['key'][] = ['celo_sepolia'];

/** How long an agent's session lasts before the user grants it again. */
export const SESSION_DAYS = 180;

/** Where a payment of the network's own coin says what it sends: no contract. */
export const NATIVE_ADDRESS: Address =
  '0x0000000000000000000000000000000000000000';

/** The network's own coin, as a token to send (its address: NATIVE_ADDRESS). */
export const nativeToken = (chain: AltanaChainInfo): Token => ({
  symbol: chain.native.symbol,
  address: NATIVE_ADDRESS,
  decimals: chain.native.decimals,
});

export const isNative = (token: { address: string }) =>
  token.address.toLowerCase() === NATIVE_ADDRESS;

/**
 * The ERC-8004 identity registry, where agents are listed, on each network
 * Altana's SDK registers on (the same address on every mainnet, another on
 * every testnet).
 */
export const IDENTITY_REGISTRY: Partial<
  Record<AltanaChainInfo['key'], Address>
> = {
  celo: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
  bnb: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
  celo_sepolia: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
  bnb_testnet: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
};

/** 8004scan's name for each network with a registry. */
const SCAN_NAMES: Partial<Record<AltanaChainInfo['key'], string>> = {
  celo: 'celo',
  bnb: 'bsc',
  celo_sepolia: 'celo-sepolia',
  bnb_testnet: 'bsc-testnet',
};

/** The agent's public page on 8004scan. */
export const agentPage = (chain: AltanaChainInfo, agentId: string) =>
  `https://8004scan.io/agents/${SCAN_NAMES[chain.key]}/${agentId}`;
