import type { Integration } from '../integration.js';

/**
 * Privy Bridge: moving money across chains with Privy's transfer action,
 * from the user's Privy wallet (it comes with it: same connection, nothing
 * to set up). Quotes change nothing; every bridge waits for the user's
 * approval in the chat.
 */
export const PRIVY_BRIDGE = {
  key: 'privy_bridge',
  name: 'Privy Bridge',
  about:
    "comes with the user's Privy wallet: moves USDC between Ethereum, Base, Arbitrum, Polygon and Solana (either way, EVM and Solana included), and ETH between Ethereum, Base and Arbitrum, to the user's own wallet on the other chain or an address they give",
  category: 'bridge',
  provider: 'privy',
  scopes: [],
  permissions: [
    {
      key: 'quote',
      label: 'See what a bridge would cost',
      tools: ['privy_bridge_quote'],
    },
    {
      key: 'bridge',
      label: 'Move money across chains, with your approval each time',
      tools: ['privy_bridge_send'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
