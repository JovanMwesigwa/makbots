import type { Integration } from '../integration.js';
import { ZEROX_CHAINS } from './zerox-network.js';

/**
 * 0x: swaps on Ethereum and Base, routed across the exchanges there
 * (Uniswap, Aerodrome, Curve, market makers…), from whichever of the
 * user's wallets is on the network: the Privy wallet (Ethereum, Base) or
 * the Altana one (Ethereum). Nothing of its own to connect. Quotes change
 * nothing; every swap waits for the user's approval in the chat (from
 * Altana, also within the agent's spending limit).
 */
export const ZEROX = {
  key: 'zerox',
  name: '0x',
  category: 'dapp',
  chains: ZEROX_CHAINS,
  provider: 'privy',
  alsoVia: ['altana'],
  scopes: [],
  about:
    "swaps tokens on Ethereum and Base from the user's wallets, at the best price across the exchanges there (Uniswap, Aerodrome, Curve and more), including newer tokens such as Base's",
  permissions: [
    {
      key: 'quote',
      label: 'Get swap prices on Ethereum and Base',
      tools: ['zerox_swap_quote'],
    },
    {
      key: 'trade',
      label: 'Swap tokens on Ethereum and Base, with your approval each time',
      tools: ['zerox_swap'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
