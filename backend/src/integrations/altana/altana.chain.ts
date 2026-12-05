import { Injectable } from '@nestjs/common';
import {
  createClient,
  deserializeSession,
  isAltanaError,
  signerFromPrivateKey,
  type Client,
  type ExecuteResult,
  type SerializedSession,
} from '@altananetwork/sdk';
import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  http,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey } from 'viem/accounts';

/**
 * The ERC-8021 attribution code every transaction is tagged with
 * ("altana,<code>"): ALTANA_APP_CODE, makbots by default. Read when first
 * needed, after the env is loaded.
 */
export const ALTANA_APP_CODE = () =>
  process.env.ALTANA_APP_CODE?.trim() || 'makbots';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import {
  ALTANA_CHAINS,
  type AltanaChainInfo,
  type Token,
} from './altana-network.js';
import {
  FEE_TIERS,
  type UniswapDeployment,
} from '../uniswap/uniswap-network.js';
import type { AaveDeployment } from '../aave/aave-network.js';

/** A Uniswap price: what comes out, the pool's fee tier, and the swap's gas. */
export interface Quote {
  amountOut: bigint;
  fee: number;
  gasEstimate: bigint;
}

const QUOTER_ABI = parseAbi([
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)',
]);
const ROUTER_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)',
]);

const POOL_ABI = parseAbi([
  'function getReserveData(address asset) view returns ((uint256 configuration,uint128 liquidityIndex,uint128 currentLiquidityRate,uint128 variableBorrowIndex,uint128 currentVariableBorrowRate,uint128 currentStableBorrowRate,uint40 lastUpdateTimestamp,uint16 id,address aTokenAddress,address stableDebtTokenAddress,address variableDebtTokenAddress,address interestRateStrategyAddress,uint128 accruedToTreasury,uint128 unbacked,uint128 isolationModeTotalDebt))',
  'function supply(address asset,uint256 amount,address onBehalfOf,uint16 referralCode)',
  'function withdraw(address asset,uint256 amount,address to) returns (uint256)',
  'function borrow(address asset,uint256 amount,uint256 interestRateMode,uint16 referralCode,address onBehalfOf)',
  'function repay(address asset,uint256 amount,uint256 interestRateMode,address onBehalfOf) returns (uint256)',
  'function getUserAccountData(address user) view returns (uint256 totalCollateralBase,uint256 totalDebtBase,uint256 availableBorrowsBase,uint256 currentLiquidationThreshold,uint256 ltv,uint256 healthFactor)',
  'function ADDRESSES_PROVIDER() view returns (address)',
]);
const ORACLE_ABI = parseAbi([
  'function getPriceOracle() view returns (address)',
  'function getAssetPrice(address asset) view returns (uint256)',
]);
/** Aave's variable rate: the only one it has left. */
const VARIABLE_RATE = 2n;

/** An Aave market for one token: its aToken (what the wallet holds once it supplies), its rate, and its state. */
export interface AaveReserve {
  aToken: Address;
  /** What the wallet owes of the token: its variable debt token. */
  debtToken: Address;
  /** The supply rate a year, in ray (1e27 = 100%), compounded each second. */
  liquidityRate: bigint;
  /** The borrow rate a year, in ray. */
  borrowRate: bigint;
  /** How much of its value can be borrowed against, in basis points (0: not collateral). */
  ltv: bigint;
  /** Where a loan against it can be liquidated, in basis points. */
  liquidationThreshold: bigint;
  borrowingEnabled: boolean;
  active: boolean;
  frozen: boolean;
  paused: boolean;
}

/**
 * The wallet's whole Aave position, in the market's base currency (US
 * dollars, 8 decimals): what's supplied as collateral, owed, and can still
 * be borrowed, and how safe it is.
 */
export interface AaveAccount {
  collateral: bigint;
  debt: bigint;
  availableBorrows: bigint;
  /** The collateral's average liquidation threshold, in basis points. */
  liquidationThreshold: bigint;
  /** Collateral × threshold ÷ debt, 18 decimals: below 1 it can be liquidated. Huge with no debt. */
  healthFactor: bigint;
}

/** The ERC-8004 identity registry's owner lookup (agents are ERC-721 tokens). */
const IDENTITY_ABI = parseAbi([
  'function ownerOf(uint256 agentId) view returns (address)',
]);
const AGENT_READS = 4;
const AGENT_READ_GAP_MS = 1_500;

/** A call in a batch the wallet's key signs. */
type Call = { to: Address; data: Hex; value: bigint };

/** A new session key: its secret, and what goes on-chain. */
export interface NewSessionKey {
  privateKey: Hex;
  address: Address;
  publicKey: Hex;
}

/**
 * What makbots does on Altana's chains itself: reading balances and tokens,
 * and paying with the wallet's key. Granting and revoking need the
 * user's passkey, so they happen in their browser. Kept apart so tests
 * stand in for the chains here.
 */
@Injectable()
export class AltanaChain {
  private client?: Client;

  private sdk(): Client {
    return (this.client ??= createClient({
      chains: ALTANA_CHAINS.map((c) => c.sdk),
      appCode: ALTANA_APP_CODE(),
      // Agents act through sessions; the wallet's own identity is the user's to set.
      agentIdentity: false,
    }));
  }

  newSessionKey(): NewSessionKey {
    const privateKey = generatePrivateKey();
    const signer = signerFromPrivateKey(privateKey);
    return { privateKey, address: signer.address, publicKey: signer.publicKey };
  }

  /** The wallet's native coin and these tokens on a chain, as raw amounts (by token address). */
  async balances(
    chain: AltanaChainInfo,
    wallet: Address,
    tokens: readonly Token[],
  ): Promise<{ native: bigint; tokens: Record<string, bigint> }> {
    const found = await this.sdk().balances({
      wallet,
      tokens: tokens.map((t) => t.address),
      chainId: chain.chainId,
    });
    return {
      native: found.native,
      tokens: Object.fromEntries(
        (found.tokens ?? []).map((t) => [
          t.address.toLowerCase(),
          t.ok ? t.raw : 0n,
        ]),
      ),
    };
  }

  /** A token's symbol and decimals, read from its contract: refused if it isn't one. */
  async tokenInfo(chain: AltanaChainInfo, address: Address): Promise<Token> {
    const client = createPublicClient({
      chain: chain.sdk.chain,
      transport: http(chain.sdk.publicRpcUrl),
    });
    try {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({
          address,
          abi: erc20Abi,
          functionName: 'decimals',
        }),
      ]);
      return { symbol: symbol.slice(0, 20), address, decimals };
    } catch {
      throw new ToolInputError(
        `There's no token at that address on ${chain.name}.`,
      );
    }
  }

  /**
   * Who owns an agent in a network's ERC-8004 registry, or null if it
   * doesn't exist. Asked a few times: a public node may not have the block
   * it was just registered in yet.
   */
  async agentOwner(
    chain: AltanaChainInfo,
    registry: Address,
    agentId: bigint,
  ): Promise<Address | null> {
    const client = createPublicClient({
      chain: chain.sdk.chain,
      transport: http(chain.sdk.publicRpcUrl),
    });
    for (let attempt = 0; attempt < AGENT_READS; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, AGENT_READ_GAP_MS));
      try {
        return await client.readContract({
          address: registry,
          abi: IDENTITY_ABI,
          functionName: 'ownerOf',
          args: [agentId],
        });
      } catch {
        // Not there (yet, on this node): asked again.
      }
    }
    return null;
  }

  /**
   * Sends a token with the session's key; the account checks the session's
   * permissions on-chain. Refusals come back as
   * IntegrationApiError, in words the agent can pass on.
   */
  async sendToken(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    token: Token,
    to: Address,
    units: bigint,
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: token.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'transfer',
          args: [to, units],
        }),
        value: 0n,
      },
    ]);
  }

  /**
   * Sends the network's own coin with the session's key: a call with no
   * data, carrying the value. Refusals as sendToken's.
   */
  async sendNative(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    to: Address,
    units: bigint,
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      { to, data: '0x', value: units },
    ]);
  }

  /**
   * The best Uniswap price for selling `amountIn` of one token for another,
   * across the pool fee tiers: what comes out, the pool's fee, and the gas
   * the swap itself takes. Null if no pool has the pair.
   */
  async quote(
    chain: AltanaChainInfo,
    uniswap: UniswapDeployment,
    tokenIn: Token,
    tokenOut: Token,
    amountIn: bigint,
  ): Promise<Quote | null> {
    const quotes = await Promise.all(
      FEE_TIERS.map((fee) =>
        this.quoteAt(chain, uniswap, tokenIn, tokenOut, amountIn, fee),
      ),
    );
    return quotes.reduce<Quote | null>(
      (best, q) => (q && (!best || q.amountOut > best.amountOut) ? q : best),
      null,
    );
  }

  /** Uniswap's price in one pool (fee tier): null if there's no such pool. */
  async quoteAt(
    chain: AltanaChainInfo,
    uniswap: UniswapDeployment,
    tokenIn: Token,
    tokenOut: Token,
    amountIn: bigint,
    fee: number,
  ): Promise<Quote | null> {
    try {
      const { result } = await this.publicClient(chain).simulateContract({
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

  /** Aave's market for a token: null if the Pool has none. */
  async aaveReserve(
    chain: AltanaChainInfo,
    aave: AaveDeployment,
    asset: Address,
  ): Promise<AaveReserve | null> {
    const data = await this.publicClient(chain).readContract({
      address: aave.pool,
      abi: POOL_ABI,
      functionName: 'getReserveData',
      args: [asset],
    });
    if (/^0x0{40}$/i.test(data.aTokenAddress)) return null;
    // ReserveConfiguration: bits 0-15 LTV, 16-31 liquidation threshold,
    // 56 active, 57 frozen, 58 borrowing enabled, 60 paused.
    const bits = (from: bigint, size = 1n) =>
      (data.configuration >> from) & ((1n << size) - 1n);
    const bit = (n: bigint) => bits(n) === 1n;
    return {
      aToken: data.aTokenAddress,
      debtToken: data.variableDebtTokenAddress,
      liquidityRate: data.currentLiquidityRate,
      borrowRate: data.currentVariableBorrowRate,
      ltv: bits(0n, 16n),
      liquidationThreshold: bits(16n, 16n),
      borrowingEnabled: bit(58n),
      active: bit(56n),
      frozen: bit(57n),
      paused: bit(60n),
    };
  }

  /**
   * Supplies to Aave with the session's key, in one batch: the Pool may
   * take exactly `amount` (counted against the token's cap, the approval
   * taken back after the batch), then the supply, to the wallet's own
   * position.
   */
  async aaveSupply(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    aave: AaveDeployment,
    supply: { token: Token; amount: bigint; onBehalfOf: Address },
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: supply.token.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [aave.pool, supply.amount],
        }),
        value: 0n,
      },
      {
        to: aave.pool,
        data: encodeFunctionData({
          abi: POOL_ABI,
          functionName: 'supply',
          args: [supply.token.address, supply.amount, supply.onBehalfOf, 0],
        }),
        value: 0n,
      },
    ]);
  }

  /** Withdraws from Aave with the session's key, back to `to` (the wallet). The largest uint256 withdraws it all. */
  async aaveWithdraw(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    aave: AaveDeployment,
    withdrawal: { token: Token; amount: bigint; to: Address },
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: aave.pool,
        data: encodeFunctionData({
          abi: POOL_ABI,
          functionName: 'withdraw',
          args: [withdrawal.token.address, withdrawal.amount, withdrawal.to],
        }),
        value: 0n,
      },
    ]);
  }

  /** The wallet's Aave position. */
  async aaveAccount(
    chain: AltanaChainInfo,
    aave: AaveDeployment,
    wallet: Address,
  ): Promise<AaveAccount> {
    const [
      collateral,
      debt,
      availableBorrows,
      liquidationThreshold,
      ,
      healthFactor,
    ] = await this.publicClient(chain).readContract({
      address: aave.pool,
      abi: POOL_ABI,
      functionName: 'getUserAccountData',
      args: [wallet],
    });
    return {
      collateral,
      debt,
      availableBorrows,
      liquidationThreshold,
      healthFactor,
    };
  }

  /** A token's price in the market's base currency (US dollars, 8 decimals), from Aave's own oracle. */
  async aavePrice(
    chain: AltanaChainInfo,
    aave: AaveDeployment,
    asset: Address,
  ): Promise<bigint> {
    const client = this.publicClient(chain);
    const provider = await client.readContract({
      address: aave.pool,
      abi: POOL_ABI,
      functionName: 'ADDRESSES_PROVIDER',
    });
    const oracle = await client.readContract({
      address: provider,
      abi: ORACLE_ABI,
      functionName: 'getPriceOracle',
    });
    return client.readContract({
      address: oracle,
      abi: ORACLE_ABI,
      functionName: 'getAssetPrice',
      args: [asset],
    });
  }

  /** Borrows from Aave with the session's key, at the variable rate, against the wallet's own collateral, into the wallet. */
  async aaveBorrow(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    aave: AaveDeployment,
    loan: { token: Token; amount: bigint; onBehalfOf: Address },
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: aave.pool,
        data: encodeFunctionData({
          abi: POOL_ABI,
          functionName: 'borrow',
          args: [
            loan.token.address,
            loan.amount,
            VARIABLE_RATE,
            0,
            loan.onBehalfOf,
          ],
        }),
        value: 0n,
      },
    ]);
  }

  /**
   * Repays the wallet's Aave loan with the session's key, in one batch: the
   * Pool may take up to `allowance`, then the repayment (the largest
   * uint256 repays it all, what's owed when it runs).
   */
  async aaveRepay(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    aave: AaveDeployment,
    repayment: {
      token: Token;
      amount: bigint;
      allowance: bigint;
      onBehalfOf: Address;
    },
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: repayment.token.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [aave.pool, repayment.allowance],
        }),
        value: 0n,
      },
      {
        to: aave.pool,
        data: encodeFunctionData({
          abi: POOL_ABI,
          functionName: 'repay',
          args: [
            repayment.token.address,
            repayment.amount,
            VARIABLE_RATE,
            repayment.onBehalfOf,
          ],
        }),
        value: 0n,
      },
    ]);
  }

  /** The network's gas price now, in wei. */
  gasPrice(chain: AltanaChainInfo): Promise<bigint> {
    return this.publicClient(chain).getGasPrice();
  }

  private publicClient(chain: AltanaChainInfo) {
    return createPublicClient({
      chain: chain.sdk.chain,
      transport: http(chain.sdk.publicRpcUrl),
    });
  }

  /**
   * Swaps on Uniswap with the session's key, in one batch: the router may
   * take exactly `amountIn` (the account counts it against the token's
   * cap, and takes any approval back after the batch), then the swap,
   * which reverts below `minOut`.
   */
  async swap(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    uniswap: UniswapDeployment,
    trade: {
      tokenIn: Token;
      tokenOut: Token;
      fee: number;
      amountIn: bigint;
      minOut: bigint;
      recipient: Address;
    },
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: trade.tokenIn.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [uniswap.router, trade.amountIn],
        }),
        value: 0n,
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
        value: 0n,
      },
    ]);
  }

  /**
   * Runs calls with the session's key; the account checks the session's
   * permissions on-chain. Refusals come back as
   * IntegrationApiError, in words the agent can pass on.
   */
  /**
   * Sends calls another app worked out (Textile's approval and settlement),
   * as one batch with the session's key. The caller checks them first: the
   * key's permissions are what the account enforces on-chain.
   */
  async sendCalls(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    calls: { to: Address; data: Hex }[],
  ): Promise<ExecuteResult> {
    return this.run(
      chain,
      stored,
      privateKey,
      calls.map((c) => ({ ...c, value: 0n })),
    );
  }

  private async run(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    calls: Call[],
  ): Promise<ExecuteResult> {
    const session = deserializeSession(
      stored,
      signerFromPrivateKey(privateKey),
    );
    let result: ExecuteResult;
    try {
      result = await this.sdk().execute({
        session,
        chainId: chain.chainId,
        calls,
      });
    } catch (error) {
      if (isAltanaError(error))
        throw new IntegrationApiError(
          400,
          refusal(error.code, error.message, chain),
        );
      throw error;
    }
    if (result.status === 'FAILED')
      throw new IntegrationApiError(
        400,
        "It didn't go through on-chain. Nothing was sent.",
      );
    return result;
  }
}

/** Why Altana refused, for the agent to tell the user. */
function refusal(code: string, message: string, chain: AltanaChainInfo) {
  switch (code) {
    case 'spend_limit_exceeded':
      return "That's over the wallet's daily cap, which the wallet enforces itself (it counts everything sent today, UTC, fees included). Nothing was sent: try a smaller amount, or tomorrow. The user can raise the cap in Apps → Altana.";
    case 'session_expired':
      return 'Your access to this wallet has expired. Nothing was sent: the user can allow it again (show them altana_show_limits).';
    case 'call_not_permitted':
      return "Your access to this wallet doesn't cover that token or chain. Nothing was sent: the user can renew the wallet's key to include it (show them altana_show_limits).";
    case 'insufficient_funds':
      return `The wallet doesn't have enough on ${chain.name} to pay this and the network fee (in ${chain.native.symbol}). Nothing was sent. ${message}`;
    default:
      return `The payment didn't go through: ${message}`;
  }
}
