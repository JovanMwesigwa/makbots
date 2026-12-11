import type { Integration } from '../integration.js';
import { networksOf } from '../wallets/dapp.js';
import { UNISWAP_DAPP } from './uniswap-network.js';

/**
 * Uniswap: agents swap tokens from any of the user's wallets on a network
 * Uniswap runs on. No account of its own: it goes through the wallet
 * (provider "altana", or "privy"), and on Altana a swap spends from the
 * same key and caps as a payment.
 */
export const UNISWAP_APP = {
  key: 'uniswap',
  name: 'Uniswap',
  category: 'dapp',
  // Where it's deployed, among the wallets' networks.
  chains: networksOf(UNISWAP_DAPP),
  provider: 'altana',
  alsoVia: ['privy'],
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
