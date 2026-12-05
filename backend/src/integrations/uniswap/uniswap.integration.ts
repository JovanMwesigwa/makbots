import { CHAIN_KEYS } from '../altana/altana-network.js';
import type { Integration } from '../integration.js';
import { UNISWAP } from './uniswap-network.js';

/**
 * Uniswap: agents swap tokens with the user's Altana wallet. No account of
 * its own: it goes through the wallet (provider "altana"), and a swap spends
 * from the same key and caps as a payment.
 */
export const UNISWAP_APP = {
  key: 'uniswap',
  name: 'Uniswap',
  category: 'dapp',
  // Where it's deployed, among the wallet's networks.
  chains: CHAIN_KEYS.filter((k) => UNISWAP[k]),
  provider: 'altana',
  scopes: [],
  permissions: [
    {
      key: 'quote',
      label: 'Get swap prices',
      tools: ['uniswap_list_tokens', 'uniswap_get_quote'],
    },
    {
      key: 'trade',
      label: 'Swap tokens, within its wallet limits',
      tools: ['uniswap_swap'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
