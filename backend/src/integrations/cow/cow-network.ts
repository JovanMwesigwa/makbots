import { keccak256, toBytes, type Address, type Hex } from 'viem';

/**
 * CoW Protocol's order book, by network (cowprotocol/services' openapi.yml):
 * the Privy wallet's networks it runs on, and the path of each in its API.
 */
export const COW_API = 'https://api.cow.fi';

export const COW_PATHS: Record<string, string> = {
  ethereum: 'mainnet',
  base: 'base',
  arbitrum: 'arbitrum_one',
  polygon: 'polygon',
};

/** Where CoW orders are placed: the Privy wallet's networks CoW runs on. */
export const COW_CHAINS: string[] = Object.keys(COW_PATHS);

/** Their chain ids, for the Privy wallet's policy. */
export const COW_CHAIN_IDS = [1, 8453, 42161, 137];

/** GPv2Settlement: the contract orders are signed for (EIP-712's verifyingContract), the same on every network. */
export const COW_SETTLEMENT: Address =
  '0x9008D19f58AAbD9eD0D60971565AA8510560ab41';

/** GPv2VaultRelayer: what the token sold is approved to (never the settlement contract). */
export const COW_VAULT_RELAYER: Address =
  '0xC92E8bdf79f0507f65a392b0ab4667716BFE0110';

/** How CoW names a network's coin, to buy it. */
export const COW_NATIVE: Address = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';

/** An order's page on CoW Explorer (its path per network, as CoW Swap links it). */
const EXPLORER_PATHS: Record<string, string> = {
  ethereum: '',
  base: '/base',
  arbitrum: '/arb1',
  polygon: '/pol',
};
export const cowOrderLink = (chain: string, uid: string) =>
  `https://explorer.cow.fi${EXPLORER_PATHS[chain] ?? ''}/orders/${uid}`;

/** The app data every makbots order carries (CoW's app-data JSON, exactly as hashed), and its hash. */
export const COW_APP_DATA =
  '{"appCode":"makbots","metadata":{},"version":"1.3.0"}';
export const COW_APP_DATA_HASH: Hex = keccak256(toBytes(COW_APP_DATA));

/** The EIP-712 domain orders and cancellations are signed in. */
export const cowDomain = (chainId: number) => ({
  name: 'Gnosis Protocol',
  version: 'v2',
  chainId,
  verifyingContract: COW_SETTLEMENT,
});

export const ORDER_TYPES = {
  Order: [
    { name: 'sellToken', type: 'address' },
    { name: 'buyToken', type: 'address' },
    { name: 'receiver', type: 'address' },
    { name: 'sellAmount', type: 'uint256' },
    { name: 'buyAmount', type: 'uint256' },
    { name: 'validTo', type: 'uint32' },
    { name: 'appData', type: 'bytes32' },
    { name: 'feeAmount', type: 'uint256' },
    { name: 'kind', type: 'string' },
    { name: 'partiallyFillable', type: 'bool' },
    { name: 'sellTokenBalance', type: 'string' },
    { name: 'buyTokenBalance', type: 'string' },
  ],
} as const;

export const CANCELLATION_TYPES = {
  OrderCancellations: [{ name: 'orderUids', type: 'bytes[]' }],
} as const;

/** A market order's room under the price, by default and at most, in basis points. */
export const DEFAULT_SLIPPAGE_BPS = 50;
export const MAX_SLIPPAGE_BPS = 500;

/** How long an order stays open: a market order, a limit order by default, and at most. */
export const MARKET_SECONDS = 30 * 60;
export const DEFAULT_LIMIT_HOURS = 24 * 7;
export const MAX_LIMIT_HOURS = 24 * 90;
