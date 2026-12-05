import type { Address } from 'viem';
import type { AltanaChainInfo } from '../altana/altana-network.js';

/** Aave v3 on one of Altana's networks: its Pool, where tokens are supplied and withdrawn. */
export interface AaveDeployment {
  pool: Address;
  /** What the agent should know about this market (a test network's own tokens). */
  note?: string;
}

/**
 * Where Aave v3 runs among Altana's networks, from Aave's address book
 * (bgd-labs/aave-address-book), each Pool checked on-chain (its reserves,
 * and their aTokens' underlying). Not on Celo Sepolia or BNB testnet.
 */
export const AAVE: Partial<Record<AltanaChainInfo['key'], AaveDeployment>> = {
  ethereum: { pool: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2' },
  bnb: { pool: '0x6807dc923806fE8Fd134338EABCA509979a7e0cB' },
  celo: { pool: '0x3E59A31363E2ad014dcbc521c4a0d5757d9f3402' },
  base_sepolia: {
    pool: '0x8bAB6d1b75f19e9eD9fCe8b9BD338844fF79aE27',
    note: "Aave's test market uses its own test tokens, not Circle's USDC: its USDC is 0xba50Cd2A20f6DA35D788639E581bca8d0B5d4D5f (from Aave's faucet, in testnet mode on app.aave.com). The user can add it in the Altana app by its address.",
  },
};

/**
 * The Pool's functions a session may call: supplying to the wallet's own
 * position and withdrawing; borrowing against it and repaying.
 */
export const SUPPLY = 'supply(address,uint256,address,uint16)';
export const WITHDRAW = 'withdraw(address,uint256,address)';
export const BORROW = 'borrow(address,uint256,uint256,uint16,address)';
export const REPAY = 'repay(address,uint256,uint256,address)';

/**
 * The least health factor a borrow or a withdrawal may leave (Aave
 * liquidates below 1): room for prices to move before the user can act.
 */
export const MIN_HEALTH_FACTOR = 1.5;
