import { Injectable } from '@nestjs/common';
import {
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  type Address,
  type PublicClient,
} from 'viem';
import type { Token } from '../altana/altana-network.js';
import type { WalletCall } from '../wallets/dapp-wallets.js';
import { FEE_TIERS, type UniswapDeployment } from './uniswap-network.js';

/** A Uniswap price: what comes out, the pool's fee tier, and the swap's gas. */
export interface Quote {
  amountOut: bigint;
  fee: number;
  gasEstimate: bigint;
}

const QUOTER_ABI = parseAbi([
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)',
]);
export const ROUTER_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)',
]);

/**
 * Uniswap v3's prices on any network, read through the wallet's public
 * node without sending anything. Kept apart so tests stand in for the
 * chain here. Never signs.
 */
@Injectable()
export class UniswapChain {
  /**
   * The best price for selling `amountIn` of one token for another, across
   * the pool fee tiers: what comes out, the pool's fee, and the gas the
   * swap itself takes. Null if no pool has the pair.
   */
  async quote(
    client: PublicClient,
    uniswap: UniswapDeployment,
    tokenIn: Token,
    tokenOut: Token,
    amountIn: bigint,
  ): Promise<Quote | null> {
    const quotes = await Promise.all(
      FEE_TIERS.map((fee) =>
        this.quoteAt(client, uniswap, tokenIn, tokenOut, amountIn, fee),
      ),
    );
    return quotes.reduce<Quote | null>(
      (best, q) => (q && (!best || q.amountOut > best.amountOut) ? q : best),
      null,
    );
  }

  /** The price in one pool (fee tier): null if there's no such pool. */
  async quoteAt(
    client: PublicClient,
    uniswap: UniswapDeployment,
    tokenIn: Token,
    tokenOut: Token,
    amountIn: bigint,
    fee: number,
  ): Promise<Quote | null> {
    try {
      const { result } = await client.simulateContract({
        address: uniswap.quoter,
        abi: QUOTER_ABI,
        functionName: 'quoteExactInputSingle',
        args: [
          {
            tokenIn: tokenIn.address,
            tokenOut: tokenOut.address,
            amountIn,
            fee,
            sqrtPriceLimitX96: 0n,
          },
        ],
      });
      return { amountOut: result[0], fee, gasEstimate: result[3] };
    } catch {
      // No pool at this fee.
      return null;
    }
  }
}

/**
 * A swap's calls: the router may take exactly `amountIn`, then the
 * single-pool swap, which reverts below `minOut`, to `recipient`.
 */
export function swapCalls(
  uniswap: UniswapDeployment,
  trade: {
    tokenIn: Token;
    tokenOut: Token;
    fee: number;
    amountIn: bigint;
    minOut: bigint;
    recipient: Address;
  },
  what: string,
): WalletCall[] {
  return [
    {
      to: trade.tokenIn.address,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [uniswap.router, trade.amountIn],
      }),
      step: `approving ${what} for Uniswap`,
    },
    {
      to: uniswap.router,
      data: encodeFunctionData({
        abi: ROUTER_ABI,
        functionName: 'exactInputSingle',
        args: [
          {
            tokenIn: trade.tokenIn.address,
            tokenOut: trade.tokenOut.address,
            fee: trade.fee,
            recipient: trade.recipient,
            amountIn: trade.amountIn,
            amountOutMinimum: trade.minOut,
            sqrtPriceLimitX96: 0n,
          },
        ],
      }),
      step: `swapping ${what}`,
    },
  ];
}
