import type { Address } from 'viem';
import type { Token } from '../altana/altana-network.js';
import type { Dapp } from '../wallets/dapp.js';

/** Uniswap v3 on a network: its router, its quoter, and the wrapped coin. */
export interface UniswapDeployment {
  /** SwapRouter02. */
  router: Address;
  /** QuoterV2: prices, read without sending anything. */
  quoter: Address;
  /** The network's coin as a token, what "ETH" or "BNB" buys. */
  wrappedNative: Token;
}

const WETH_L2 = {
  symbol: 'WETH',
  address: '0x4200000000000000000000000000000000000006',
  decimals: 18,
} as const;

/**
 * Where Uniswap v3 runs, by network key (the same key whichever wallet is
 * there), each address checked on-chain (the router's factory and WETH9,
 * the quoter's price for USDC). Not on Celo Sepolia or BNB testnet: Base
 * Sepolia is the test network.
 */
export const UNISWAP: Partial<Record<string, UniswapDeployment>> = {
  ethereum: {
    router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    wrappedNative: {
      symbol: 'WETH',
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      decimals: 18,
    },
  },
  base: {
    router: '0x2626664c2603336E57B271c5C0b26F421741e481',
    quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
    wrappedNative: WETH_L2,
  },
  arbitrum: {
    router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    wrappedNative: {
      symbol: 'WETH',
      address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
      decimals: 18,
    },
  },
  optimism: {
    router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    wrappedNative: WETH_L2,
  },
  polygon: {
    router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    wrappedNative: {
      symbol: 'WPOL',
      address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
      decimals: 18,
    },
  },
  celo: {
    router: '0x5615CDAb10dc425a742d643d949a7F474C01abc4',
    quoter: '0x82825d0554fA07f7FC52Ab63c961F330fdEFa8E8',
    // CELO is a token itself.
    wrappedNative: {
      symbol: 'CELO',
      address: '0x471EcE3750Da237f93B8E339c536989b8978a438',
      decimals: 18,
    },
  },
  bnb: {
    router: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2',
    quoter: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077',
    wrappedNative: {
      symbol: 'WBNB',
      address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
      decimals: 18,
    },
  },
  base_sepolia: {
    router: '0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4',
    quoter: '0xC5290058841028F1614F3A6F0F5816cAd0df5E27',
    wrappedNative: WETH_L2,
  },
};

/** Uniswap for the wallet layer: its networks with each wallet, and the wrapped coin as a known token. */
export const UNISWAP_DAPP: Dapp = {
  name: 'Uniswap',
  networks: {
    altana: ['ethereum', 'bnb', 'celo', 'base_sepolia'],
    privy: [
      'ethereum',
      'base',
      'arbitrum',
      'optimism',
      'polygon',
      'base_sepolia',
    ],
  },
  extraTokens: (key) => {
    const wrapped = UNISWAP[key]?.wrappedNative;
    return wrapped ? [wrapped] : [];
  },
};

/** The router's one swap function a session may call: a single-pool swap with a minimum out. */
export const EXACT_INPUT_SINGLE =
  'exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))';

/** The pool fee tiers tried for the best price (in hundredths of a basis point). */
export const FEE_TIERS = [100, 500, 3000, 10000] as const;

/** Slippage when the agent doesn't say: 1%. Never more than 5%. */
export const DEFAULT_SLIPPAGE_BPS = 100;
export const MAX_SLIPPAGE_BPS = 500;
