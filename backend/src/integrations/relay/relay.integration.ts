import type { Integration } from '../integration.js';
import { PRIVY_RELAY_ORIGINS, RELAY_ORIGINS } from './relay-network.js';

/**
 * Relay: bridges and swaps, from whichever of the user's wallets is on the
 * network: the Altana wallet (Celo, BNB Chain, Ethereum) or the Privy one
 * (Ethereum, Base, Arbitrum, Optimism, Polygon). It comes with either: no
 * account of its own. Quotes change nothing; every bridge and swap waits
 * for the user's approval in the chat (from Altana, also within the
 * agent's spending limit).
 */
export const RELAY = {
  key: 'relay',
  name: 'Relay',
  about:
    "bridges and swaps from the user's wallets. Bridge: moves USDC and USDT from Celo, BNB Chain or Ethereum (Altana wallet) or Ethereum, Base, Arbitrum, Optimism or Polygon (Privy wallet) to Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, Celo, Solana or Tron, usually within seconds, to the user's own wallet there or an address they give; one coin can arrive as the other, swapped on the way out when needed. Swap: tokens on any of those networks, routed across the exchanges there (e.g. USDT for USDC on Celo, USDC for ETH on Base)",
  category: 'dapp',
  chains: [...new Set([...RELAY_ORIGINS, ...PRIVY_RELAY_ORIGINS])],
  provider: 'altana',
  alsoVia: ['privy'],
  scopes: [],
  permissions: [
    {
      key: 'quote',
      label: 'See bridge and swap prices',
      tools: ['relay_bridge_quote', 'relay_swap_quote'],
    },
    {
      key: 'bridge',
      label: 'Move money across chains, with your approval each time',
      tools: ['relay_bridge_send'],
      requires: ['quote'],
    },
    {
      key: 'trade',
      label: 'Swap tokens, with your approval each time',
      tools: ['relay_swap'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
