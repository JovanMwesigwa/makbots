/**
 * What the user's Privy wallet signs for Polymarket, for its policy
 * (wallet.client.ts): all on Polygon, all EIP-712 typed data. From
 * @polymarket/client 0.21.0's production environment.
 */
export const POLYMARKET_CHAIN_ID = 137;

/** The exchanges whose orders it signs (standard, neg risk, v3). */
export const POLYMARKET_EXCHANGES = [
  '0xE111180000d2663C0091e4f400237545B87B996B',
  '0xe2222d279d744050d28e00520010520000310F59',
  '0xe3333700cA9d93003F00f0F71f8515005F6c00Aa',
] as const;

/**
 * Signing in to Polymarket's order book (its trading credentials): typed
 * data with no verifying contract, matched on its fixed message instead.
 */
export const CLOB_AUTH = {
  primaryType: 'ClobAuth',
  types: {
    ClobAuth: [
      { name: 'address', type: 'address' },
      { name: 'timestamp', type: 'string' },
      { name: 'nonce', type: 'uint256' },
      { name: 'message', type: 'string' },
    ],
  },
  message: 'This message attests that I control the given wallet',
} as const;
