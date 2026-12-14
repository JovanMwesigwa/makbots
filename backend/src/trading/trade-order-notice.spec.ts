import { describe, expect, it } from 'vitest';
import {
  AFTER_EXPIRY_MS,
  LATER_CHECK_MS,
  SOON_CHECK_MS,
  nextCheck,
} from './trade-orders.service.js';
import { noticeText, priceOf } from './trade-order-notice.js';

const USDC = { symbol: 'USDC', decimals: 6 };
const WETH = { symbol: 'WETH', decimals: 18 };

const order = {
  kind: 'limit',
  chainName: 'Base',
  providerName: 'CoW Protocol',
  sellSymbol: 'WETH',
  sellDecimals: 18,
  sellAmount: '1000000000000000000',
  buySymbol: 'USDC',
  buyDecimals: 6,
  buyAmount: '4000000000',
  link: 'https://explorer.cow.fi/base/orders/0xabc',
};

describe('priceOf', () => {
  it('quotes one of the more valuable token, whichever side was sold', () => {
    // Sold 1 WETH for 4,000 USDC.
    expect(priceOf(10n ** 18n, WETH, 4_000_000_000n, USDC)).toBe(
      '1 WETH ≈ 4,000 USDC',
    );
    // Sold 3,000 USDC for 1 WETH: still per WETH, not 0.00033 WETH a USDC.
    expect(priceOf(3_000_000_000n, USDC, 10n ** 18n, WETH)).toBe(
      '1 WETH ≈ 3,000 USDC',
    );
  });

  it('has no price for nothing traded', () => {
    expect(priceOf(0n, USDC, 10n ** 18n, WETH)).toBeUndefined();
  });
});

describe('noticeText', () => {
  it('says what filled, at what price, and how much over the least asked', () => {
    expect(
      noticeText(order, {
        status: 'filled',
        sold: '1000000000000000000',
        bought: '4012500000',
      }),
    ).toBe(
      "Your limit order on Base filled: sold 1 WETH for 4,012.5 USDC (1 WETH ≈ 4,012.5 USDC). That's 12.5 USDC more than the least you asked for. It's in your wallet. [See it on CoW Protocol](https://explorer.cow.fi/base/orders/0xabc)",
    );
  });

  it('leaves out the extra when it filled at exactly the least asked', () => {
    expect(
      noticeText(
        { ...order, kind: 'market' },
        { status: 'filled', sold: order.sellAmount, bought: order.buyAmount },
      ),
    ).toBe(
      "Your order on Base filled: sold 1 WETH for 4,000 USDC (1 WETH ≈ 4,000 USDC). It's in your wallet. [See it on CoW Protocol](https://explorer.cow.fi/base/orders/0xabc)",
    );
  });

  it('says nothing was traded when it expired or was cancelled elsewhere', () => {
    expect(noticeText(order, { status: 'expired' })).toBe(
      'Your limit order on Base to sell 1 WETH for at least 4,000 USDC expired without filling. Nothing was traded: the WETH stayed in your wallet. [See it on CoW Protocol](https://explorer.cow.fi/base/orders/0xabc)',
    );
    expect(noticeText(order, { status: 'cancelled' })).toContain(
      'was cancelled outside makbots. Nothing was traded',
    );
  });
});

describe('nextCheck', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const at = (ms: number) => new Date(now + ms);

  it('checks a new order soon, an older one less often', () => {
    const week = 7 * 86_400_000;
    expect(
      nextCheck({ createdAt: at(-60_000), expiresAt: at(week) }, now),
    ).toEqual(at(SOON_CHECK_MS));
    expect(
      nextCheck({ createdAt: at(-3_600_000), expiresAt: at(week) }, now),
    ).toEqual(at(LATER_CHECK_MS));
  });

  it('checks just after it expires, never later', () => {
    expect(
      nextCheck({ createdAt: at(-3_600_000), expiresAt: at(60_000) }, now),
    ).toEqual(at(60_000 + AFTER_EXPIRY_MS));
  });

  it('keeps checking slowly when the exchange still says open past its expiry', () => {
    expect(
      nextCheck({ createdAt: at(-86_400_000), expiresAt: at(-3_600_000) }, now),
    ).toEqual(at(LATER_CHECK_MS));
  });
});
