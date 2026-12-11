import type { Address } from 'viem';

/** 0x's Swap API (v2). */
export const ZEROX_API = 'https://api.0x.org';

/**
 * 0x's AllowanceHolder: the one contract a swap calls, and the one the
 * token sold is approved to (never 0x's Settler). The same address on
 * Ethereum and Base.
 */
export const ALLOWANCE_HOLDER: Address =
  '0x0000000000001fF3684f28c67538d4D072C22734';

/** AllowanceHolder's one function a swap calls: it holds the approval for the length of the call. */
export const EXEC = 'exec(address,address,uint256,address,bytes)';

/** How 0x names a network's coin. */
export const ZEROX_NATIVE: Address =
  '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';

/** Where 0x swaps, by wallet: the Privy wallet on Ethereum and Base, the Altana one on Ethereum. */
export const ZEROX_NETWORKS = {
  altana: ['ethereum'],
  privy: ['ethereum', 'base'],
} as const;

export const ZEROX_CHAINS: string[] = [
  ...new Set([...ZEROX_NETWORKS.altana, ...ZEROX_NETWORKS.privy]),
];

export const DEFAULT_SLIPPAGE_BPS = 100;
export const MAX_SLIPPAGE_BPS = 500;

/** Tokens 0x knows by symbol beyond the wallet's own: WETH for the Altana wallet on Ethereum. */
export const ZEROX_TOKENS: Partial<
  Record<string, { symbol: string; address: Address; decimals: number }[]>
> = {
  ethereum: [
    {
      symbol: 'WETH',
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      decimals: 18,
    },
  ],
};
