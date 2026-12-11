import type { Integration } from '../integration.js';
import { networksOf } from '../wallets/dapp.js';
import { TEXTILE_DAPP } from './textile-network.js';

/**
 * Textile FX: agents swap stablecoins across currencies (cNGN, IDRX, wBRL…
 * for USDT, USDC) from any of the user's wallets on a network Textile
 * settles on, at market makers' prices. No account of its own: it goes
 * through the wallet (provider "altana", or "privy"), and on Altana a swap
 * spends from the same key and limits as a payment.
 */
export const TEXTILE_APP = {
  key: 'textile',
  name: 'Textile',
  category: 'dapp',
  // Where it's deployed, among the wallets' networks.
  chains: networksOf(TEXTILE_DAPP),
  provider: 'altana',
  alsoVia: ['privy'],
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
