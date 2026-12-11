import type { Integration } from '../integration.js';
import { SOLANA } from '../wallet/wallet-network.js';

/**
 * Jupiter: swaps on Solana from the user's Privy wallet (its Solana address),
 * at the best price across Solana's exchanges (Jupiter's routers compete,
 * market makers included). Nothing of its own to
 * connect: it comes with the wallet. Every swap waits for the user's
 * approval in the chat.
 */
export const JUPITER = {
  key: 'jupiter',
  name: 'Jupiter',
  category: 'dapp',
  chains: [SOLANA.key],
  provider: 'privy',
  scopes: [],
  about:
    "swaps tokens on Solana from the user's Privy wallet, at the best price across Solana's exchanges",
  permissions: [
    {
      key: 'quote',
      label: 'Find tokens and get swap prices on Solana',
      tools: ['jupiter_search_tokens', 'jupiter_get_quote'],
    },
    {
      key: 'trade',
      label: 'Swap tokens on Solana, with your approval each time',
      tools: ['jupiter_swap'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
