import type { Address } from 'viem';
import type { AltanaChainInfo, Token } from '../altana/altana-network.js';

/** Uniswap v3 on one of Altana's networks: its router, its quoter, and the wrapped coin. */
export interface UniswapDeployment {
  /** SwapRouter02. */
  router: Address;
  /** QuoterV2: prices, read without sending anything. */
  quoter: Address;
  /** The network's coin as a token, what "ETH" or "BNB" buys. */
  wrappedNative: Token;
}

/**
 * Where Uniswap v3 runs among Altana's networks, each address checked
 * on-chain (the router's and quoter's factory, the router's WETH9). Not on
 * Celo Sepolia or BNB testnet: Base Sepolia is the test network.
 */
export const UNISWAP: Partial<
  Record<AltanaChainInfo['key'], UniswapDeployment>
> = {
  ethereum: {
    router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    wrappedNative: {
      symbol: 'WETH',
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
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
    wrappedNative: {
      symbol: 'WETH',
      address: '0x4200000000000000000000000000000000000006',
      decimals: 18,
    },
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
