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
import type { AaveDeployment } from './aave-network.js';

export const POOL_ABI = parseAbi([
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
export const VARIABLE_RATE = 2n;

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

/**
 * Reading Aave v3 on any network, through the wallet's public node: a
 * token's market, a wallet's position, and Aave's own price. Kept apart
 * so tests stand in for the chain here. Never signs.
 */
@Injectable()
export class AaveChain {
  /** Aave's market for a token: null if the Pool has none. */
  async reserve(
    client: PublicClient,
    aave: AaveDeployment,
    asset: Address,
  ): Promise<AaveReserve | null> {
    const data = await client.readContract({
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

  /** The wallet's Aave position. */
  async account(
    client: PublicClient,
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
    ] = await client.readContract({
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
  async price(
    client: PublicClient,
    aave: AaveDeployment,
    asset: Address,
  ): Promise<bigint> {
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
}

/** Letting the Pool take `units` of a token: the step before a supply or a repayment. */
export const approveCall = (
  aave: AaveDeployment,
  token: Token,
  units: bigint,
  step: string,
): WalletCall => ({
  to: token.address,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [aave.pool, units],
  }),
  step,
});

/** A call to the Pool. */
export const poolCall = (
  aave: AaveDeployment,
  step: string,
  ...[functionName, args]:
    | ['supply', readonly [Address, bigint, Address, number]]
    | ['withdraw', readonly [Address, bigint, Address]]
    | ['borrow', readonly [Address, bigint, bigint, number, Address]]
    | ['repay', readonly [Address, bigint, bigint, Address]]
): WalletCall => ({
  to: aave.pool,
  data: encodeFunctionData({
    abi: POOL_ABI,
    functionName,
    args,
  } as Parameters<typeof encodeFunctionData<typeof POOL_ABI>>[0]),
  step,
});
