/**
 * Limitless's contracts on Base, and what its live bets sign. Kept apart
 * (no imports) so the Privy wallet's policy (../wallet/wallet.client.ts)
 * can allow exactly these.
 */

export const LIMITLESS_CHAIN_ID = 8453;

/** USDC on Base: what bets are paid in. */
export const LIMITLESS_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
/** The Conditional Tokens contract: the shares, and redeeming them. */
export const LIMITLESS_CTF = '0xC9c98965297Bc527861c898329Ee280632B76e18';

/**
 * Its exchanges ("venues"), each with its fee module and, for markets in a
 * group (negative risk), its adapter. Orders are signed for the market's
 * exchange: one not listed here is refused (the wallet's policy allows
 * only these).
 */
export const LIMITLESS_EXCHANGES: readonly {
  exchange: string;
  feeModule: string;
  adapter: string | null;
}[] = [
  {
    exchange: '0x05c748E2f4DcDe0ec9Fa8DDc40DE6b867f923fa5',
    feeModule: '0x7B6ffe5bA8B5ec7afB0AaBaE629D12dA5bC62565',
    adapter: null,
  },
  {
    exchange: '0xe3E00BA3a9888d1DE4834269f62ac008b4BB5C47',
    feeModule: '0x01b7dF643247B377D5c39FcC40b9c28B4A827524',
    adapter: '0x6151EF8368b6316c1aa3C68453EF083ad31E712D',
  },
];

/** How Limitless's sign-in message (GET /auth/signing-message) starts: the wallet signs only these. */
export const LIMITLESS_SIGN_IN = 'Welcome to Limitless Exchange!';

/** An order, as Limitless's exchanges take it signed (EIP-712). */
export const LIMITLESS_ORDER_TYPES = {
  Order: [
    { name: 'salt', type: 'uint256' },
    { name: 'maker', type: 'address' },
    { name: 'signer', type: 'address' },
    { name: 'taker', type: 'address' },
    { name: 'tokenId', type: 'uint256' },
    { name: 'makerAmount', type: 'uint256' },
    { name: 'takerAmount', type: 'uint256' },
    { name: 'expiration', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'feeRateBps', type: 'uint256' },
    { name: 'side', type: 'uint8' },
    { name: 'signatureType', type: 'uint8' },
  ],
} as const;

export const limitlessDomain = (exchange: string) => ({
  name: 'Limitless CTF Exchange',
  version: '1',
  chainId: LIMITLESS_CHAIN_ID,
  verifyingContract: exchange,
});
