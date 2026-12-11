import { Injectable } from '@nestjs/common';
import { parseAbi } from 'viem';
import { evmClient } from '../integrations/wallet/evm-chains.js';
import { walletNetworkNamed } from '../integrations/wallet/wallet-network.js';

/** Tokens playbooks can follow, with their Chainlink USD feed on Ethereum (8 decimals). */
export const FEEDS = {
  ETH: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419',
  BTC: '0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c',
  SOL: '0x4ffC43a60e009B551865A93d232E33Fce9f01507',
} as const;
export type FeedToken = keyof typeof FEEDS;
export const FEED_TOKENS = Object.keys(FEEDS) as FeedToken[];

const ABI = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
]);
/**
 * How old each feed's price may be before it's too stale to act on: a bit
 * over how often Chainlink updates it even when the price holds still
 * (hourly for ETH and BTC, daily for SOL).
 */
const MAX_AGE_S: Record<FeedToken, number> = {
  ETH: 2 * 60 * 60,
  BTC: 2 * 60 * 60,
  SOL: 25 * 60 * 60,
};

export interface Price {
  token: FeedToken;
  usd: number;
  /** When the feed last updated (ISO). */
  at: string;
}

/**
 * USD prices from Chainlink's feeds on Ethereum, read from a public node:
 * no key, and the same price on-chain apps see. Each is read on its own:
 * the map has the ones that could be read and are fresh, so one stale
 * feed doesn't lose the others. Tests replace this.
 */
@Injectable()
export class PriceFeeds {
  async prices(tokens: FeedToken[]): Promise<Map<FeedToken, Price>> {
    const client = evmClient(walletNetworkNamed('ethereum')!);
    const read = await Promise.allSettled(
      tokens.map(async (token) => {
        const [, answer, , updatedAt] = await client.readContract({
          address: FEEDS[token],
          abi: ABI,
          functionName: 'latestRoundData',
        });
        const age = Date.now() / 1000 - Number(updatedAt);
        if (answer <= 0n || age > MAX_AGE_S[token])
          throw new Error(`The ${token} price feed is stale.`);
        return {
          token,
          usd: Number(answer) / 1e8,
          at: new Date(Number(updatedAt) * 1000).toISOString(),
        };
      }),
    );
    const rows = read.flatMap((r) =>
      r.status === 'fulfilled' ? [r.value] : [],
    );
    return new Map(rows.map((r) => [r.token, r]));
  }
}
