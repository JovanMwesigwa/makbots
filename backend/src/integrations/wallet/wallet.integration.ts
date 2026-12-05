import type { Integration } from '../integration.js';

/**
 * The user's wallet (Privy, on Base): one wallet, shared by the agents the
 * user lets use it. Seeing it changes nothing; every payment out waits for
 * the user's approval in the chat.
 */
export const WALLET = {
  key: 'wallet',
  name: 'Wallet',
  category: 'wallet',
  provider: 'privy',
  // Nothing to sign in to: the wallet is made when it's connected.
  scopes: [],
  permissions: [
    {
      key: 'view',
      label: "See the wallet's address and balance",
      tools: ['wallet_get_balance'],
    },
    {
      key: 'send',
      label: 'Send money, with your approval each time',
      tools: ['wallet_send'],
      requires: ['view'],
    },
  ],
} as const satisfies Integration;
