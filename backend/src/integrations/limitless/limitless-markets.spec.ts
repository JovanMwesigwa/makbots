import { describe, expect, it } from 'vitest';
import {
  bookOf,
  domainsOf,
  eventOf,
  isFirst,
  marketOf,
  type LimitlessMarket,
} from './limitless-markets.js';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const LATER = Date.parse('2026-12-20T18:00:00Z');

const single = (over: Partial<LimitlessMarket> = {}): LimitlessMarket => ({
  id: 1,
  slug: 'btc-above-120k-1797',
  title: 'Will BTC be above $120k on Dec 20?',
  status: 'FUNDED',
  expired: false,
  expirationTimestamp: LATER,
  marketType: 'single',
  tradeType: 'clob',
  prices: [0.31, 0.69],
  tokens: { yes: '111', no: '222' },
  winningOutcomeIndex: null,
  payoutNumerators: null,
  volumeFormatted: '1520.4',
  properties: [{ propertyKeySlug: 'domain', value: ['crypto'] }],
  ...over,
});

const match = (): LimitlessMarket => ({
  id: 10,
  slug: 'laliga-sevilla-vs-racing-1797',
  title: 'LaLiga: Sevilla vs Racing',
  status: 'FUNDED',
  expirationTimestamp: LATER,
  marketType: 'group',
  tradeType: 'group',
  automationType: 'sports',
  volumeFormatted: '300',
  markets: [
    single({
      slug: 'draw-1797',
      title: 'Draw',
      orderInGroup: 2,
      prices: [0.25, 0.75],
    }),
    single({
      slug: 'sevilla-1797',
      title: 'Sevilla',
      orderInGroup: 0,
      prices: [0.6, 0.4],
    }),
    single({
      slug: 'racing-1797',
      title: 'Racing',
      orderInGroup: 1,
      prices: [0.15, 0.85],
    }),
    single({
      slug: 'closed-1797',
      title: 'Old',
      status: 'LOCKED',
      orderInGroup: 3,
    }),
  ],
});

describe('Limitless markets', () => {
  it('maps a Yes/No market: its outcomes, prices, tokens and end', () => {
    const m = marketOf(single(), undefined, NOW);
    expect(m).toMatchObject({
      id: 'btc-above-120k-1797',
      question: 'Will BTC be above $120k on Dec 20?',
      label: null,
      outcomes: [
        { name: 'Yes', price: 0.31, tokenId: '111', assetId: '111' },
        { name: 'No', price: 0.69, tokenId: '222' },
      ],
      volumeUsd: 1520,
      endDate: new Date(LATER).toISOString(),
      closed: false,
      acceptingOrders: true,
      winner: null,
      payouts: null,
    });
    expect(domainsOf(single())).toEqual(['crypto']);
  });

  it('names an up-or-down market Up and Down', () => {
    const m = marketOf(
      single({ title: 'BTC Up or Down: 6PM' }),
      undefined,
      NOW,
    );
    expect(m.outcomes.map((o) => o.name)).toEqual(['Up', 'Down']);
    expect(isFirst('up')).toBe(true);
    expect(isFirst('Down')).toBe(false);
  });

  it('reads a decided market: the winner, a split, and an AMM price in percent', () => {
    const won = marketOf(
      single({
        status: 'RESOLVED',
        winningOutcomeIndex: 1,
        payoutNumerators: [0, 1],
      }),
      undefined,
      NOW,
    );
    expect(won).toMatchObject({ closed: true, winner: 'No', payouts: [0, 1] });
    const split = marketOf(
      single({ status: 'RESOLVED', payoutNumerators: [50, 50] }),
      undefined,
      NOW,
    );
    expect(split).toMatchObject({ winner: null, payouts: [0.5, 0.5] });
    const byIndex = marketOf(
      single({ status: 'RESOLVED', winningOutcomeIndex: 0 }),
      undefined,
      NOW,
    );
    expect(byIndex.payouts).toEqual([1, 0]);
    const amm = marketOf(
      single({ tradeType: 'amm', prices: [40, 60] }),
      undefined,
      NOW,
    );
    expect(amm.outcomes[0].price).toBe(0.4);
    expect(amm.closed).toBe(true);
  });

  it("makes a match an event of its open markets, in the match's order, named in it", () => {
    const e = eventOf(match(), 8, NOW)!;
    expect(e).toMatchObject({
      id: 'laliga-sevilla-vs-racing-1797',
      title: 'LaLiga: Sevilla vs Racing',
      marketCount: 3,
    });
    expect(e.markets.map((m) => m.label)).toEqual([
      'Sevilla',
      'Racing',
      'Draw',
    ]);
    expect(e.markets[0].question).toBe('LaLiga: Sevilla vs Racing: Sevilla');
    // A market alone is an event of one; one that's ended, none.
    expect(eventOf(single(), 8, NOW)!.markets).toHaveLength(1);
    expect(
      eventOf(single({ expirationTimestamp: NOW - 1 }), 8, NOW),
    ).toBeNull();
  });

  it('gives the Yes book as it is, and the No book mirrored, in shares', () => {
    const book = {
      bids: [{ price: 0.58, size: 20_000_000 }],
      asks: [{ price: 0.61, size: 10_500_000 }],
    };
    expect(bookOf(book, true)).toEqual({
      bids: [{ price: '0.58', size: '20' }],
      asks: [{ price: '0.61', size: '10.5' }],
    });
    expect(bookOf(book, false)).toEqual({
      bids: [{ price: '0.39', size: '10.5' }],
      asks: [{ price: '0.42', size: '20' }],
    });
  });
});
