import { Injectable } from '@nestjs/common';
import {
  concatHex,
  encodeFunctionData,
  erc20Abi,
  pad,
  stringToHex,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { ToolInputError } from '../integration-tools.js';

/**
 * Moving USDC between the wallet's networks and Hyperliquid with Circle's
 * CCTP (developers.circle.com/cctp, "CCTP on HyperCore"): USDC is burned
 * on the network it's on and minted on HyperEVM, where Circle's forwarder
 * credits it to the same address's Hyperliquid perps balance. Withdrawals
 * go back the same way. No Arbitrum hop: Base, Ethereum, Optimism and
 * Polygon go straight in.
 */

/** Circle's TokenMessengerV2: the same address on every network here. */
export const TOKEN_MESSENGER_V2: Address =
  '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d';
/** Circle's forwarder on HyperEVM: both the mint recipient and the only caller, or the USDC is stuck for good. */
export const CCTP_FORWARDER: Address =
  '0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757';
/** HyperEVM's CCTP domain: where deposits are minted and withdrawals leave from. */
export const HYPEREVM_DOMAIN = 19;

/** Each wallet network's CCTP domain, Base first (the one picked when it holds enough). */
export const CCTP_DOMAINS = {
  base: 6,
  arbitrum: 3,
  optimism: 2,
  ethereum: 0,
  polygon: 7,
} as const;
export type CctpNetwork = keyof typeof CCTP_DOMAINS;
export const CCTP_NETWORKS = Object.keys(CCTP_DOMAINS) as CctpNetwork[];
export const isCctpNetwork = (key: string): key is CctpNetwork =>
  key in CCTP_DOMAINS;

/** Networks with Fast Transfer (seconds, for a small fee); Polygon's standard one is already fast. */
const FAST: readonly CctpNetwork[] = [
  'base',
  'arbitrum',
  'optimism',
  'ethereum',
];
export const FAST_THRESHOLD = 1000;
export const STANDARD_THRESHOLD = 2000;
export const finalityFor = (network: CctpNetwork) =>
  FAST.includes(network) ? FAST_THRESHOLD : STANDARD_THRESHOLD;

/** How long a deposit takes, in words. */
export const depositTime = (network: CctpNetwork) =>
  network === 'ethereum' ? 'in under a minute' : 'in about 20 seconds';

/** Gas the forwarder gets on the network a withdrawal arrives on (Circle's example). */
export const WITHDRAW_GAS_LIMIT = 200_000;

/**
 * The hook that tells Circle's forwarder where to credit: "cctp-forward"
 * (24 bytes), version 0, the length of what follows (24), the Hyperliquid
 * address, and the balance (0: perps).
 */
export function forwardHook(recipient: Address): Hex {
  return concatHex([
    pad(stringToHex('cctp-forward'), { size: 24, dir: 'right' }),
    toHex(0, { size: 4 }),
    toHex(24, { size: 4 }),
    recipient,
    toHex(0, { size: 4 }),
  ]);
}

const DEPOSIT_FOR_BURN_WITH_HOOK = [
  {
    type: 'function',
    name: 'depositForBurnWithHook',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'amount', type: 'uint256' },
      { name: 'destinationDomain', type: 'uint32' },
      { name: 'mintRecipient', type: 'bytes32' },
      { name: 'burnToken', type: 'address' },
      { name: 'destinationCaller', type: 'bytes32' },
      { name: 'maxFee', type: 'uint256' },
      { name: 'minFinalityThreshold', type: 'uint32' },
      { name: 'hookData', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;
export const DEPOSIT_SIGNATURE =
  'depositForBurnWithHook(uint256,uint32,bytes32,address,bytes32,uint256,uint32,bytes)';
export { DEPOSIT_FOR_BURN_WITH_HOOK };

/** The two calls of a deposit: approve exactly the amount to Circle, then burn it for the forwarder. */
export function depositCalls(o: {
  usdc: Address;
  units: bigint;
  maxFee: bigint;
  network: CctpNetwork;
  recipient: Address;
}) {
  const forwarder = pad(CCTP_FORWARDER, { size: 32 });
  return [
    {
      to: o.usdc,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [TOKEN_MESSENGER_V2, o.units],
      }),
    },
    {
      to: TOKEN_MESSENGER_V2,
      data: encodeFunctionData({
        abi: DEPOSIT_FOR_BURN_WITH_HOOK,
        functionName: 'depositForBurnWithHook',
        args: [
          o.units,
          HYPEREVM_DOMAIN,
          forwarder,
          o.usdc,
          forwarder,
          o.maxFee,
          finalityFor(o.network),
          forwardHook(o.recipient),
        ],
      }),
    },
  ];
}

/** One of Circle's fee answers: the protocol fee in basis points, and the forwarder's fee in USDC units. */
interface FeeEntry {
  finalityThreshold: number;
  minimumFee: number;
  forwardFee?: { low?: number; med?: number; medium?: number; high?: number };
}

/** What a transfer costs, in USDC units (6 decimals). */
export interface CctpFees {
  /** The most the burn may pay: protocol fee and the forwarder's high estimate. */
  maxFee: bigint;
  /** What it's likely to cost. */
  expected: bigint;
}

/**
 * Circle's fee API (Iris): what a transfer between two domains costs now,
 * with the forwarder's fee. Tests replace it.
 */
@Injectable()
export class CircleIris {
  readonly base = 'https://iris-api.circle.com';

  async fees(
    source: number,
    destination: number,
    hyperCoreDeposit: boolean,
  ): Promise<FeeEntry[]> {
    const url = `${this.base}/v2/burn/USDC/fees/${source}/${destination}?forward=true${hyperCoreDeposit ? '&hyperCoreDeposit=true' : ''}`;
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ToolInputError(
        "Circle's fee service can't be reached right now: try again in a minute. Nothing was sent.",
      );
    }
    if (!response.ok)
      throw new ToolInputError(
        `Circle's fee service answered ${response.status}: try again in a minute. Nothing was sent.`,
      );
    return (await response.json()) as FeeEntry[];
  }
}

/** The fees for `units` at a finality, from Circle's answer. */
export function feesFor(
  entries: FeeEntry[],
  units: bigint,
  finality: number,
): CctpFees {
  const entry =
    entries.find((e) => e.finalityThreshold === finality) ??
    entries.find((e) => e.finalityThreshold === STANDARD_THRESHOLD) ??
    entries[0];
  if (!entry)
    throw new ToolInputError(
      "Circle's fee service gave no fee for this route. Nothing was sent.",
    );
  // Basis points, possibly fractional: rounded up to the unit.
  const bps = BigInt(Math.round((entry.minimumFee ?? 0) * 100));
  const protocol = (units * bps + 999_999n) / 1_000_000n;
  const f = entry.forwardFee ?? {};
  const med = BigInt(Math.ceil(f.med ?? f.medium ?? f.high ?? f.low ?? 0));
  const high = BigInt(Math.ceil(f.high ?? f.med ?? f.medium ?? f.low ?? 0));
  return { maxFee: protocol + high, expected: protocol + med };
}
