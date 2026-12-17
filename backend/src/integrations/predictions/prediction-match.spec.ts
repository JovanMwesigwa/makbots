import { describe, expect, it } from 'vitest';
import type { Event, Market } from './prediction-markets.js';
import {
  eventScore,
  groupEvents,
  matchMarkets,
  numbersOf,
  propScore,
  wordsOf,
} from './prediction-match.js';

const market = (
  id: string,
  label: string | null,
  question = label ?? id,
  outcomes = ['Yes', 'No'],
): Market => ({
  id,
  question,
  slug: id,
  label,
  outcomes: outcomes.map((name, i) => ({
    name,
    price: i ? 0.4 : 0.6,
    tokenId: `${id}-${i}`,
    assetId: `${id}-${i}`,
  })),
  volumeUsd: 0,
  volume24hUsd: 0,
  liquidityUsd: 0,
  dayChange: null,
  endDate: null,
  closed: false,
  acceptingOrders: true,
  minShares: 0,
  winner: null,
  payouts: null,
  kind: null,
});

const event = (
  id: string,
  title: string,
  endDate: string | null,
  markets: Market[],
): Event => ({
  id,
  slug: id,
  title,
  endDate,
  volumeUsd: 0,
  volume24hUsd: 0,
  marketCount: markets.length,
  teams: [],
  markets,
});

// As each venue lists them (December 2026).
const polyMatch = event(
  'p1',
  'Sevilla FC vs. Real Racing Club',
  '2026-12-19T13:00:00Z',
  [
    market('p-sev', 'Sevilla FC', 'Will Sevilla FC win on 2026-12-19?'),
    market('p-draw', 'Draw (Sevilla FC vs. Real Racing Club)'),
    market(
      'p-rac',
      'Real Racing Club',
      'Will Real Racing Club win on 2026-12-19?',
    ),
  ],
);
const lmtsMatch = event(
  'l1',
  'LaLiga, Sevilla vs Racing Santander',
  '2026-12-19T15:00:00Z',
  [
    market('l-sev', 'Sevilla'),
    market('l-rac', 'Racing Santander'),
    market('l-draw', 'Draw'),
  ],
);
const polyBtc = event(
  'p2',
  'What price will Bitcoin hit December 14-20?',
  '2026-12-21T05:00:00Z',
  [
    market('p-62', '↑ 62,000', 'Will Bitcoin reach $62,000 December 14-20?'),
    market('p-60', '↑ 60,000', 'Will Bitcoin reach $60,000 December 14-20?'),
    market('p-50', '↓ 50,000', 'Will Bitcoin dip to $50,000 December 14-20?'),
  ],
);
const lmtsBtc = event(
  'l2',
  'What price will Bitcoin hit December 14-20?',
  '2026-12-21T05:00:00Z',
  [
    market('l-60', '↑ 60,000'),
    market('l-62', '↑ 62,000'),
    market('l-50up', '↑ 50,000'),
  ],
);
const polyBtcMonth = event(
  'p3',
  'What price will Bitcoin hit in December?',
  '2027-01-01T05:00:00Z',
  [market('p-m100', '↑ 100,000')],
);

describe('prediction matching', () => {
  it('reads the numbers that pick a bet out, not days or years', () => {
    expect(
      numbersOf('Will Bitcoin reach $62,000 December 14-20, 2026?'),
    ).toEqual([62_000]);
    expect(numbersOf('BTC above $120k')).toEqual([120_000]);
    expect(numbersOf('Fed cuts 50 bps')).toEqual([50]);
    expect(numbersOf('Inflation above 3.5%')).toEqual([3.5]);
    expect([...wordsOf('Will BTC be above $120k?')]).toEqual([
      'bitcoin',
      'above',
    ]);
  });

  it('matches a game by its two teams, whatever each venue calls them', () => {
    expect(eventScore(polyMatch, lmtsMatch)).toBeGreaterThanOrEqual(0.75);
    const other = event(
      'l9',
      'LaLiga, Sevilla vs Real Madrid',
      '2026-12-19T15:00:00Z',
      [],
    );
    expect(eventScore(polyMatch, other)).toBe(0);
  });

  it('pairs each side of a game: the team with the team, a draw with the draw', () => {
    const pairs = matchMarkets(polyMatch, lmtsMatch).map(([a, b]) => [
      a.id,
      b.id,
    ]);
    expect(pairs).toEqual(
      expect.arrayContaining([
        ['p-sev', 'l-sev'],
        ['p-draw', 'l-draw'],
        ['p-rac', 'l-rac'],
      ]),
    );
    expect(pairs).toHaveLength(3);
  });

  it('pairs a price ladder by threshold and direction, and keeps other weeks apart', () => {
    expect(eventScore(polyBtc, lmtsBtc)).toBe(1);
    expect(eventScore(polyBtc, polyBtcMonth)).toBe(0);
    const pairs = matchMarkets(polyBtc, lmtsBtc).map(([a, b]) => [a.id, b.id]);
    expect(pairs).toHaveLength(2);
    expect(pairs).toEqual(
      expect.arrayContaining([
        ['p-60', 'l-60'],
        ['p-62', 'l-62'],
      ]),
    );
    // Down to 50k isn't up to 50k.
    expect(propScore(polyBtc.markets[2], lmtsBtc.markets[2])).toBe(0);
  });

  it("doesn't pair a two-team market with a Yes/No one", () => {
    const named = market('nba', null, 'Lakers vs. Celtics', [
      'Lakers',
      'Celtics',
    ]);
    expect(propScore(named, market('l', 'Lakers'))).toBe(0);
  });

  it('groups the same events across venues, and keeps what one venue alone has', () => {
    const groups = groupEvents([
      [polyMatch, polyBtc, polyBtcMonth],
      [lmtsBtc, lmtsMatch],
    ]);
    expect(groups.map((g) => g.map((e) => e.id))).toEqual([
      ['p1', 'l1'],
      ['p2', 'l2'],
      ['p3'],
    ]);
  });
});
