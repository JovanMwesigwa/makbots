import { CHAIN_KEYS } from '../altana/altana-network.js';
import type { Integration } from '../integration.js';
import { TEXTILE } from './textile-network.js';

/**
 * Textile FX: agents swap stablecoins across currencies (cNGN, IDRX, wBRL…
 * for USDT, USDC) with the user's Altana wallet, at market makers' prices.
 * No account of its own: it goes through the wallet (provider "altana"),
 * and a swap spends from the same key and limits as a payment.
 */
export const TEXTILE_APP = {
  key: 'textile',
  name: 'Textile',
  category: 'dapp',
  // Where it's deployed, among the wallet's networks.
  chains: CHAIN_KEYS.filter((k) => TEXTILE[k]),
  provider: 'altana',
  scopes: [],
  permissions: [
    {
      key: 'quote',
      label: 'Get FX prices',
      tools: ['textile_list_pairs', 'textile_get_quote'],
    },
    {
      key: 'trade',
      label: 'Swap currencies, within its wallet limits',
      tools: ['textile_swap'],
      requires: ['quote'],
    },
  ],
} as const satisfies Integration;
