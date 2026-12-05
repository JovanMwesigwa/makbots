import { CHAIN_KEYS } from '../altana/altana-network.js';
import type { Integration } from '../integration.js';
import { AAVE } from './aave-network.js';

/**
 * Aave: agents lend the user's tokens to earn interest, and borrow against
 * them, from their Altana wallet. No account of its own: it goes through the wallet (provider
 * "altana"), and a supply spends from the same key and caps as a payment.
 */
export const AAVE_APP = {
  key: 'aave',
  name: 'Aave',
  category: 'dapp',
  // Where it's deployed, among the wallet's networks.
  chains: CHAIN_KEYS.filter((k) => AAVE[k]),
  provider: 'altana',
  scopes: [],
  permissions: [
    {
      key: 'view',
      label: 'See lending rates and what the wallet has supplied',
      tools: ['aave_list_markets'],
    },
    {
      key: 'lend',
      label: 'Supply and withdraw tokens, within its wallet limits',
      tools: ['aave_supply', 'aave_withdraw'],
      requires: ['view'],
    },
    {
      key: 'borrow',
      label:
        'Borrow against what the wallet supplied, and repay, within its wallet limits',
      tools: ['aave_borrow', 'aave_repay'],
      requires: ['view'],
    },
  ],
} as const satisfies Integration;
