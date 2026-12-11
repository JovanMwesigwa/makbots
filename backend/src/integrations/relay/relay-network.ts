import type { Address } from 'viem';
import {
  ALTANA_CHAINS,
  type AltanaChainInfo,
} from '../altana/altana-network.js';
import { WALLET_NETWORKS } from '../wallet/wallet-network.js';

export const RELAY_API = 'https://api.relay.link';

/**
 * Relay's depository: where a bridge's money goes on the chain it leaves
 * from, for a solver to pay it out on the other. The same contract on
 * Celo, BNB Chain and Ethereum (checked on-chain, the same code on each).
 */
export const RELAY_DEPOSITORY: Address =
  '0x4cD00E387622C35bDDB9b4c962C136462338BC31';

/** The depository's one call a session may make: a token deposit, for a quote's order. */
export const DEPOSIT_ERC20 = 'depositErc20(address,address,uint256,bytes32)';

/**
 * Relay's approval proxy, for swaps on one chain: it pulls the tokens it's
 * told to (and was approved for) from the wallet, then runs the route's
 * calls. The same contract on Celo, BNB Chain and Ethereum.
 */
export const RELAY_APPROVAL_PROXY: Address =
  '0x5567954cD026CEbFE486062cb75848e0f1c12E58';

/** The proxy's one call a session may make. */
export const TRANSFER_AND_MULTICALL =
  'transferAndMulticall(address[],uint256[],(address,bool,uint256,bytes)[],address,address,bytes)';

/**
 * Tokens Relay swaps on a network beyond the built-in USDC and USDT and
 * the user's own: its coin as a token (CELO is one on Celo; wrapped
 * elsewhere), so prices compare with Uniswap's.
 */
export const RELAY_SWAP_TOKENS: Partial<
  Record<
    AltanaChainInfo['key'],
    { symbol: string; address: Address; decimals: number }[]
  >
> = {
  celo: [
    {
      symbol: 'CELO',
      address: '0x471EcE3750Da237f93B8E339c536989b8978a438',
      decimals: 18,
    },
  ],
  bnb: [
    {
      symbol: 'WBNB',
      address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
      decimals: 18,
    },
  ],
  ethereum: [
    {
      symbol: 'WETH',
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      decimals: 18,
    },
  ],
};

/** The Altana networks money can leave from: its mainnets Relay serves. */
export const RELAY_ORIGINS: readonly AltanaChainInfo['key'][] = [
  'celo',
  'bnb',
  'ethereum',
];

export const relayOrigin = (key: AltanaChainInfo['key']) =>
  RELAY_ORIGINS.includes(key);

/** The Privy wallet's networks money can leave from (and swap on): its mainnets. */
export const PRIVY_RELAY_ORIGINS: readonly string[] = WALLET_NETWORKS.filter(
  (n) => !n.testnet,
).map((n) => n.key);

/** The stablecoins a Relay bridge moves. */
export const RELAY_ASSETS = ['USDC', 'USDT'] as const;
export type RelayAsset = (typeof RELAY_ASSETS)[number];

/** Where an address lives: an EVM chain, Solana or Tron. */
export type AddressKind = 'evm' | 'solana' | 'tron';

/** A chain money can arrive on, and its stablecoins there. */
export interface RelayDestination {
  key: string;
  name: string;
  /** The logo the card shows. */
  family: string;
  /** Relay's id for it (Solana's and Tron's are Relay's own). */
  chainId: number;
  kind: AddressKind;
  tokens: Partial<Record<RelayAsset, { address: string; decimals: number }>>;
}

const altana = (key: AltanaChainInfo['key']): RelayDestination => {
  const c = ALTANA_CHAINS.find((x) => x.key === key)!;
  return {
    key: c.key,
    name: c.name,
    family: c.family,
    chainId: c.chainId,
    kind: 'evm',
    tokens: Object.fromEntries(
      Object.entries(c.tokens).map(([s, t]) => [
        s,
        { address: t.address, decimals: t.decimals },
      ]),
    ),
  };
};

/** Every chain a Relay bridge can arrive on, with Relay's ids and the tokens' addresses there. */
export const RELAY_DESTINATIONS: readonly RelayDestination[] = [
  altana('ethereum'),
  {
    key: 'base',
    name: 'Base',
    family: 'base',
    chainId: 8453,
    kind: 'evm',
    tokens: {
      USDC: {
        address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        decimals: 6,
      },
    },
  },
  {
    key: 'arbitrum',
    name: 'Arbitrum',
    family: 'arbitrum',
    chainId: 42161,
    kind: 'evm',
    tokens: {
      USDC: {
        address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
        decimals: 6,
      },
      USDT: {
        address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
        decimals: 6,
      },
    },
  },
  {
    key: 'optimism',
    name: 'Optimism',
    family: 'optimism',
    chainId: 10,
    kind: 'evm',
    tokens: {
      USDC: {
        address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
        decimals: 6,
      },
      USDT: {
        address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58',
        decimals: 6,
      },
    },
  },
  {
    key: 'polygon',
    name: 'Polygon',
    family: 'polygon',
    chainId: 137,
    kind: 'evm',
    tokens: {
      USDC: {
        address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
        decimals: 6,
      },
      USDT: {
        address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
        decimals: 6,
      },
    },
  },
  altana('bnb'),
  altana('celo'),
  {
    key: 'solana',
    name: 'Solana',
    family: 'solana',
    chainId: 792703809,
    kind: 'solana',
    tokens: {
      USDC: {
        address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        decimals: 6,
      },
      USDT: {
        address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
        decimals: 6,
      },
    },
  },
  {
    key: 'tron',
    name: 'Tron',
    family: 'tron',
    chainId: 728126428,
    kind: 'tron',
    tokens: {
      USDT: { address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6 },
    },
  },
];

export const RELAY_DESTINATION_KEYS = RELAY_DESTINATIONS.map((d) => d.key);

/** Slippage when the agent doesn't say: 1%. Never more than 5%. */
export const DEFAULT_SLIPPAGE_BPS = 100;
export const MAX_SLIPPAGE_BPS = 500;
