import { Injectable } from '@nestjs/common';

/** A swap to price: on which network, what's sold and bought, and how much is sold. */
export type SwapAsk = {
  chain: string;
  /** A symbol ("USDT") or contract address. */
  from: string;
  to: string;
  amount: string;
};

/** One app's price for a swap, in a shape every app shares, to compare. */
export interface SwapOffer {
  /** What arrives, in the bought token's units: what offers are ranked by. */
  amountOut: bigint;
  tokenOut: { symbol: string; address: string; decimals: number };
  /** "about 4.99 USDC". */
  get: string;
  minimumReceived: string;
  /** The app's own fees, in words ("0.05% pool fee", "$0.001"). */
  fees?: string;
  /** About what the network charges, in its coin. */
  networkFee?: string;
  priceImpact?: string;
  canSwap: boolean;
  whyNot?: string[];
  /** The wallet it swaps from, when the app runs on more than one ("Altana", "Privy"). */
  wallet?: string;
  /** What to add to its swap function's input to swap as priced (which wallet, where both are). */
  swapInput?: Record<string, string>;
}

/** An app that swaps tokens: where it runs, its functions, and its price for a swap. */
export interface SwapSource {
  /** The integration's key. */
  app: string;
  name: string;
  /** The wallet it swaps from ("Altana"), when it runs on one only; else each offer says. */
  wallet?: string;
  /** The networks it swaps on. */
  chains: readonly string[];
  quoteTool: string;
  swapTool: string;
  offer(userId: string, agentId: string, ask: SwapAsk): Promise<SwapOffer>;
}

/**
 * Every app that swaps tokens, each added by its own module when it
 * starts, so find_best_swap compares them all without knowing any: a new
 * swap app registers here and is compared from then on.
 */
@Injectable()
export class SwapSources {
  private readonly sources: SwapSource[] = [];

  register(source: SwapSource) {
    if (!this.sources.some((s) => s.app === source.app))
      this.sources.push(source);
  }

  on(chain: string): SwapSource[] {
    return this.sources.filter((s) => s.chains.includes(chain));
  }

  chains(): string[] {
    return [...new Set(this.sources.flatMap((s) => s.chains))];
  }
}
