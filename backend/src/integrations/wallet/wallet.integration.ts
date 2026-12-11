import type { Integration } from '../integration.js';

/**
 * The user's wallet in their own Privy app (bring your own keys), on several
 * networks: one wallet, shared by the agents the user lets use it. Seeing it
 * changes nothing; every payment out waits for the user's approval in the
 * chat.
 */
export const WALLET = {
  key: 'wallet',
  name: 'Privy wallet',
  about:
    "in the user's own Privy app: one EVM address on Ethereum, Base, Arbitrum, Optimism, Polygon and Base Sepolia (ETH or POL, and USDC), a Solana address (SOL and USDC), and Sui and Tron addresses to receive on (no balances or sending there yet)",
  category: 'wallet',
  provider: 'privy',
  // No sign-in: the user enters their Privy app's keys (wallet.controller.ts).
  scopes: [],
  permissions: [
    {
      key: 'view',
      label: "See the wallet's address and balance",
      tools: ['wallet_get_balance', 'wallet_show_deposit'],
    },
    {
      key: 'send',
      label: 'Send money, with your approval each time',
      tools: ['wallet_send'],
      requires: ['view'],
    },
  ],
} as const satisfies Integration;
