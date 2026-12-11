import type { Integration } from '../integration.js';

/**
 * The user's Altana wallet: a smart account whose admin is their passkey,
 * shared by the agents they allow. Seeing it changes nothing. Sending goes
 * through the wallet's key, which the user grants once with their passkey:
 * an agent allowed to send pays on its own, within its spending limit.
 */
export const ALTANA = {
  key: 'altana',
  name: 'Altana',
  about:
    'a passkey smart wallet on the EVM networks the user turns on in the Altana app (such as Celo and BNB Chain); no Solana',
  category: 'wallet',
  provider: 'altana',
  // Nothing to sign in to: the wallet is the user's passkey.
  scopes: [],
  permissions: [
    {
      key: 'view',
      label: "See the wallet's address and balance",
      tools: [
        'altana_get_balance',
        'altana_show_limits',
        'altana_show_deposit',
      ],
    },
    {
      key: 'send',
      label: 'Send payments, within its spending limit',
      tools: ['altana_send'],
      requires: ['view'],
    },
  ],
} as const satisfies Integration;
