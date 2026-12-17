import { describe, expect, it } from 'vitest';
import {
  buyFill,
  chance,
  opportunitiesOf,
  outcomeNamed,
  payoutOf,
  resultWords,
  sellFill,
} from '../predictions/prediction-markets.js';
import { eventOf, marketOf, type GammaMarket } from './polymarket-markets.js';

const gamma = (over: Partial<GammaMarket> = {}): GammaMarket => ({
  id: '1',
  question: 'Will the Fed cut in March?',
  slug: 'fed-cut-march',
  outcomes: '["Yes", "No"]',
  outcomePrices: '["0.625", "0.375"]',
  clobTokenIds: '["111", "222"]',
  volume: '65398.24',
  volume24hr: 1200.5,
  liquidityNum: 6800,
  endDate: '2027-03-20T00:00:00Z',
  closed: false,
  ...over,
});

describe('Polymarket markets', () => {
  it('reads outcomes, prices and tokens from the strings Gamma sends', () => {
    const m = marketOf(gamma());
    expect(m.outcomes).toEqual([
      { name: 'Yes', price: 0.625, tokenId: '111', assetId: '111' },
      { name: 'No', price: 0.375, tokenId: '222', assetId: '222' },
    ]);
    expect(m).toMatchObject({
      volumeUsd: 65398,
      closed: false,
      acceptingOrders: true,
      winner: null,
    });
    expect(outcomeNamed(m, ' yes ')?.tokenId).toBe('111');
    expect(outcomeNamed(m, 'Maybe')).toBeNull();
  });

  it('orders a v2 market by its position ids', () => {
    const m = marketOf(gamma({ version: 'v2', positionIds: ['901', '902'] }));
    expect(m.outcomes.map((o) => o.assetId)).toEqual(['901', '902']);
    expect(m.outcomes[0].tokenId).toBe('111');
  });

  it('knows a decided market and its winner', () => {
    expect(
      marketOf(gamma({ closed: true, outcomePrices: '["0", "1"]' })).winner,
    ).toBe('No');
    // Closed but not yet paid out: no winner yet.
    expect(marketOf(gamma({ closed: true })).winner).toBeNull();
  });

  it('pays a split (50-50) result, and waits on a closed market not yet resolved', () => {
    const split = marketOf(
      gamma({
        closed: true,
        outcomePrices: '["0.5", "0.5"]',
        resolutionStatus: 'resolved',
      }),
    );
    expect(split.winner).toBeNull();
    expect(payoutOf(split, 'yes')).toBe(0.5);
    expect(payoutOf(split, 'No')).toBe(0.5);
    expect(resultWords(split)).toBe('as a split (Yes 50¢, No 50¢ a share)');

    // Closed, its result still to come: the last prices aren't payouts.
    const waiting = marketOf(
      gamma({ closed: true, outcomePrices: '["0.97", "0.03"]' }),
    );
    expect(payoutOf(waiting, 'Yes')).toBeNull();
    const proposed = marketOf(
      gamma({
        closed: true,
        outcomePrices: '["0.5", "0.5"]',
        resolutionStatus: 'proposed',
      }),
    );
    expect(payoutOf(proposed, 'Yes')).toBeNull();

    // A plain win: 1 and 0.
    const won = marketOf(gamma({ closed: true, outcomePrices: '["0", "1"]' }));
    expect([payoutOf(won, 'Yes'), payoutOf(won, 'No')]).toEqual([0, 1]);
    expect(resultWords(won)).toBe('No');
  });

  it("lists an event's open markets, likeliest first", () => {
    const e = eventOf({
      id: '9',
      title: 'Fed decision in March?',
      markets: [
        gamma({ id: 'a', outcomePrices: '["0.2", "0.8"]' }),
        gamma({ id: 'b', outcomePrices: '["0.7", "0.3"]' }),
        gamma({ id: 'c', closed: true }),
      ],
    });
    expect(e.markets.map((m) => m.id)).toEqual(['b', 'a']);
    expect(e.marketCount).toBe(2);
  });

  it("lists a game's winner market first, then the busiest", () => {
    const team = (id: string, kind: string, volume24hr: number) =>
      gamma({
        id,
        outcomes: '["Warriors", "Pacers"]',
        outcomePrices: '["0.9", "0.1"]',
        sportsMarketType: kind,
        volume24hr,
      });
    const e = eventOf({
      id: '7',
      title: 'Warriors vs. Pacers',
      teams: [
        {
          name: 'Warriors',
          color: '#1D428A',
          logo: 'https://polymarket-upload.s3.us-east-2.amazonaws.com/gsw.png',
        },
        {
          name: 'Pacers',
          color: 'javascript:alert(1)',
          logo: 'https://x.test/p.png',
        },
      ],
      markets: [
        team('spread', 'spreads', 500),
        team('total', 'totals', 900),
        team('winner', 'moneyline', 100),
      ],
    });
    // Only a colour and Polymarket's own images.
    expect(e.teams).toEqual([
      {
        name: 'Warriors',
        alias: null,
        color: '#1D428A',
        logo: 'https://polymarket-upload.s3.us-east-2.amazonaws.com/gsw.png',
      },
      { name: 'Pacers', alias: null, color: null, logo: null },
    ]);
    expect(e.markets.map((m) => [m.id, m.kind])).toEqual([
      ['winner', 'moneyline'],
      ['total', 'totals'],
      ['spread', 'spreads'],
    ]);
  });

  it('fills a paper buy through the asks, cheapest first', () => {
    const asks = [
      { price: '0.65', size: '100' },
      { price: '0.63', size: '10' },
      { price: '0.64', size: '50' },
    ];
    // $20: 10 at 0.63 ($6.30), then 21.40625 at 0.64 ($13.70).
    const f = buyFill(asks, 20);
    expect(f.usd).toBeCloseTo(20);
    expect(f.shares).toBeCloseTo(31.40625);
    expect(f.avgPrice).toBeCloseTo(20 / 31.40625);
    expect(f.partial).toBe(false);
    // More than the book holds: a partial fill.
    expect(buyFill(asks, 1000).partial).toBe(true);
  });

  it('fills a paper sale through the bids, best first', () => {
    const bids = [
      { price: '0.60', size: '100' },
      { price: '0.62', size: '10' },
    ];
    const f = sellFill(bids, 30);
    expect(f.usd).toBeCloseTo(10 * 0.62 + 20 * 0.6);
    expect(f.shares).toBe(30);
    expect(sellFill([], 5)).toMatchObject({ shares: 0, usd: 0, partial: true });
  });

  it('says a price as a chance', () => {
    expect(chance(0.625)).toBe('62.5%');
    expect(chance(0.0065)).toBe('0.65%');
  });

  it('picks opportunities with why: a big move, closing soon, a coin flip, the busiest', () => {
    const now = Date.parse('2027-03-01T00:00:00Z');
    const ev = (id: string, over: Partial<GammaMarket>, volume24hr: number) =>
      eventOf({
        id,
        title: `Event ${id}`,
        volume24hr,
        endDate: over.endDate ?? '2027-06-01T00:00:00Z',
        markets: [gamma({ id, ...over, volume24hr })],
      });
    const events = [
      ev('quiet', { outcomePrices: '["0.9","0.1"]' }, 100),
      ev('moved', { oneDayPriceChange: 0.12 }, 500),
      ev('soon', { endDate: '2027-03-02T12:00:00Z' }, 50),
      ev('flip', { outcomePrices: '["0.5","0.5"]' }, 20_000),
    ];
    const picked = opportunitiesOf(events, 5, now);
    expect(picked.map((e) => e.id)).toEqual(['moved', 'flip', 'soon', 'quiet']);
    expect(picked[0].why[0]).toBe('Odds up 12 points today, to 62.5%');
    expect(picked[2].why[0]).toBe(
      'Decided in 36 hours, still open: Will the Fed cut in March? at 62.5%',
    );
    // A coin flip that's also among the busiest outranks closing soon.
    expect(picked[1].why).toEqual([
      'A near coin flip: Yes 50%, No 50%',
      'Among the most traded today ($20,000)',
    ]);
    // In the top three by volume only, so it still comes, last.
    expect(picked[3].why).toEqual(['Among the most traded today ($100)']);
    expect(opportunitiesOf(events, 2, now)).toHaveLength(2);
  });
});
