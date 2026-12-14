import { significant } from '../integrations/amounts.js';

/** What a notice needs to know about an order (a TradeOrder's fields). */
export interface NoticeOrder {
  kind: string;
  chainName: string;
  providerName: string;
  sellSymbol: string;
  sellDecimals: number;
  sellAmount: string;
  buySymbol: string;
  buyDecimals: number;
  buyAmount: string;
  link: string;
}

export type NoticeOutcome =
  | { status: 'filled'; sold: string; bought: string }
  | { status: 'expired' | 'cancelled' };

/** To 6 significant digits, with thousands separated: "4,012.5", "0.0052". */
export const figure = (units: bigint, decimals: number) =>
  significant(units, decimals, 6).replace(/^\d+/, (whole) =>
    BigInt(whole).toLocaleString('en-US'),
  );

/** "4,012.5 USDC". */
export const amountOf = (
  units: string | bigint,
  token: { symbol: string; decimals: number },
) => `${figure(BigInt(units), token.decimals)} ${token.symbol}`;

const amount = (units: string | bigint, decimals: number, symbol: string) =>
  amountOf(units, { symbol, decimals });

/**
 * The price a trade happened at, quoted the way people read it: one of the
 * more valuable token in the other ("1 WETH ≈ 3,010 USDC", never
 * "1 USDC ≈ 0.000332 WETH"), whichever side was sold.
 */
export function priceOf(
  sold: bigint,
  sell: { symbol: string; decimals: number },
  bought: bigint,
  buy: { symbol: string; decimals: number },
): string | undefined {
  if (sold === 0n || bought === 0n) return undefined;
  // What 1 of the token sold got, in the bought token's units.
  const perSold = (bought * 10n ** BigInt(sell.decimals)) / sold;
  if (perSold >= 10n ** BigInt(buy.decimals))
    return `1 ${sell.symbol} ≈ ${figure(perSold, buy.decimals)} ${buy.symbol}`;
  const perBought = (sold * 10n ** BigInt(buy.decimals)) / bought;
  return `1 ${buy.symbol} ≈ ${figure(perBought, sell.decimals)} ${sell.symbol}`;
}

/**
 * What the agent says when an order closes on its own: it filled (what
 * traded, at what price, and how much better than the least asked), it
 * expired, or it was cancelled outside makbots. Plain words and a link to
 * the order; Markdown the chat shows and Telegram and Slack flatten.
 */
export function noticeText(order: NoticeOrder, outcome: NoticeOutcome): string {
  const what = order.kind === 'limit' ? 'limit order' : 'order';
  const sell = amount(order.sellAmount, order.sellDecimals, order.sellSymbol);
  const least = amount(order.buyAmount, order.buyDecimals, order.buySymbol);
  const link = `[See it on ${order.providerName}](${order.link})`;
  if (outcome.status === 'filled') {
    const sold = BigInt(outcome.sold);
    const bought = BigInt(outcome.bought);
    const price = priceOf(
      sold,
      { symbol: order.sellSymbol, decimals: order.sellDecimals },
      bought,
      { symbol: order.buySymbol, decimals: order.buyDecimals },
    );
    const extra = bought - BigInt(order.buyAmount);
    return [
      `Your ${what} on ${order.chainName} filled: sold ${amount(sold, order.sellDecimals, order.sellSymbol)} for ${amount(bought, order.buyDecimals, order.buySymbol)}${price ? ` (${price})` : ''}.`,
      extra > 0n
        ? `That's ${amount(extra, order.buyDecimals, order.buySymbol)} more than the least you asked for. It's in your wallet.`
        : "It's in your wallet.",
      link,
    ].join(' ');
  }
  const why =
    outcome.status === 'expired'
      ? 'expired without filling'
      : 'was cancelled outside makbots';
  return [
    `Your ${what} on ${order.chainName} to sell ${sell} for at least ${least} ${why}.`,
    `Nothing was traded: the ${order.sellSymbol} stayed in your wallet.`,
    link,
  ].join(' ');
}
