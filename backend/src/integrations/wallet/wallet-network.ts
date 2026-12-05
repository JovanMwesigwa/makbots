/** A network the wallet can be on: Base, or its test network. */
export interface WalletNetwork {
  key: 'base_sepolia' | 'base';
  /** As people read it. */
  name: string;
  chainId: number;
  /** USDC's contract on it (6 decimals). */
  usdc: `0x${string}`;
  /** Where a transaction can be looked at: `${explorer}/tx/${hash}`. */
  explorer: string;
}

const NETWORKS: Record<WalletNetwork['key'], WalletNetwork> = {
  base_sepolia: {
    key: 'base_sepolia',
    name: 'Base Sepolia (test network)',
    chainId: 84532,
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    explorer: 'https://sepolia.basescan.org',
  },
  base: {
    key: 'base',
    name: 'Base',
    chainId: 8453,
    usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    explorer: 'https://basescan.org',
  },
};

/**
 * The network wallets are on: PRIVY_NETWORK, the test network (Base
 * Sepolia) unless it says "base". A wallet's Privy policy only lets it send
 * on the network it was made for.
 */
export function walletNetwork(): WalletNetwork {
  return process.env.PRIVY_NETWORK === 'base'
    ? NETWORKS.base
    : NETWORKS.base_sepolia;
}

/** Are Privy's keys set on this server? (Agents aren't offered a wallet otherwise.) */
export function privyConfigured(): boolean {
  return Boolean(process.env.PRIVY_APP_ID && process.env.PRIVY_APP_SECRET);
}
