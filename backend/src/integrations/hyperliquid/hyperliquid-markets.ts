/**
 * Hyperliquid's markets and its number rules, without calling it: asset
 * ids, and prices and sizes written the way it takes them.
 */

/** One perpetuals market, as makbots uses it. */
export interface PerpMarket {
  /** As Hyperliquid names it: "BTC", or "xyz:GOLD" on a builder-deployed (HIP-3) exchange. */
  name: string;
  /** The exchange it's on: "" for Hyperliquid's own, else its name ("xyz"). */
  dex: string;
  /** What orders name it by. */
  assetId: number;
  /** Sizes are rounded to this many decimals. */
  szDecimals: number;
  maxLeverage: number;
  /** Cross margin isn't allowed on it. */
  isolatedOnly: boolean;
  /** Prices now, in USD (or the exchange's collateral). */
  markPx: number;
  midPx?: number;
  /** Yesterday's price, for the day's change. */
  prevDayPx?: number;
  /** Hourly funding rate, as a fraction (0.0000125 = 0.00125%). */
  funding?: number;
  openInterest?: number;
  dayVolumeUsd?: number;
  /** Hyperliquid's own details (builder exchanges'): "stocks", "preipo", "commodities"… */
  category?: string;
  /** Words it's known by, e.g. ["anthropic", "claude"] for xyz:ANT. */
  keywords?: string[];
}

/** Whether a market is known by these words: its ticker, or one of its keywords. */
export function marketMatches(m: PerpMarket, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const symbol = m.name.replace(/^[^:]*:/, '').toLowerCase();
  return (
    m.name.toLowerCase().includes(q) ||
    symbol.includes(q) ||
    !!m.keywords?.some((k) => k.toLowerCase().includes(q))
  );
}

/** The asset id of the `index`th market on the `dexIndex`th exchange (0: Hyperliquid's own). */
export const assetIdOf = (dexIndex: number, index: number): number =>
  dexIndex === 0 ? index : 100_000 + dexIndex * 10_000 + index;

/** The exchange a market is on, from its name: "xyz:GOLD" is on "xyz". */
export const dexOf = (market: string): string =>
  market.includes(':') ? market.slice(0, market.indexOf(':')) : '';

/** A number as Hyperliquid takes it: plain decimals, no trailing zeros. */
export function plain(value: number, decimals: number): string {
  const fixed = value.toFixed(Math.max(0, decimals));
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

/**
 * A price as Hyperliquid accepts it on a perp: at most 5 significant
 * figures and at most 6 − szDecimals decimals (whole numbers always pass).
 */
export function priceText(price: number, szDecimals: number): string {
  if (!(price > 0)) throw new RangeError('A price must be above zero.');
  if (Number.isInteger(price) && price >= 10_000) return String(price);
  const significant = Number(price.toPrecision(5));
  return plain(significant, 6 - szDecimals);
}

/** A size in the market's units, rounded down to its decimals (never more than asked for). */
export function sizeText(size: number, szDecimals: number): string {
  const factor = 10 ** szDecimals;
  return plain(Math.floor(size * factor + 1e-9) / factor, szDecimals);
}

/**
 * The limit price of an order meant to fill now: `slippage` (a fraction)
 * past the price, up for a buy and down for a sell.
 */
export const marketPrice = (
  price: number,
  isBuy: boolean,
  slippage: number,
  szDecimals: number,
) => priceText(price * (isBuy ? 1 + slippage : 1 - slippage), szDecimals);

/**
 * About where an isolated position is liquidated: where its loss eats the
 * margin down to the maintenance margin (half the initial margin at the
 * market's highest leverage). Cross positions depend on the whole account.
 */
export function liquidationEstimate(
  entry: number,
  isLong: boolean,
  leverage: number,
  maxLeverage: number,
): number {
  const maintenance = 1 / (2 * maxLeverage);
  const side = isLong ? 1 : -1;
  return entry - (side * (entry / leverage)) / (1 - maintenance * side);
}

/** A USD amount in words: "$1,234.56". */
export const usd = (value: number) =>
  `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** A price in words, with as many digits as it has. */
export const priceWords = (value: number) =>
  `$${value.toLocaleString('en-US', { maximumSignificantDigits: 6 })}`;
