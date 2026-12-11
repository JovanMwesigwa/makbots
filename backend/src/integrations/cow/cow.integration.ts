import type { Integration } from '../integration.js';
import { COW_CHAINS } from './cow-network.js';

/**
 * CoW Protocol: market and limit orders from the user's Privy wallet on
 * Ethereum, Base, Arbitrum and Polygon, filled by competing solvers at the
 * price or better, with no gas to place or cancel an order. Nothing of its
 * own to connect. Every order waits for the user's approval in the chat.
 */
export const COW = {
  key: 'cow',
  name: 'CoW Protocol',
  category: 'dapp',
  chains: COW_CHAINS,
  provider: 'privy',
  scopes: [],
  about:
    "market and limit orders from the user's Privy wallet on Ethereum, Base, Arbitrum and Polygon: a limit order sells a token when it reaches a price (or better) and stays open until it fills or expires; protected from front-running, and no gas to place or cancel one",
  permissions: [
    {
      key: 'quote',
      label: 'See prices and your CoW orders',
      tools: ['cow_get_quote', 'cow_list_orders'],
    },
    {
      key: 'trade',
      label: 'Place orders with your approval each time, and cancel them',
      tools: ['cow_place_order', 'cow_cancel_order'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
