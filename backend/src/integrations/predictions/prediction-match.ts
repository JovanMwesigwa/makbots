/**
 * The same event and the same bet on different venues, matched in code:
 * a match by its two teams, a price ladder by its thresholds, anything
 * else by its title's words, each with an end within two days of the
 * other's. A match is a proposal, not a promise: two venues can settle
 * the "same" market differently (another price source, another cutoff),
 * so the agent reads both rules before treating them as one bet.
 */
import type { Event, Market } from './prediction-markets.js';

/** Words that say nothing about which event or bet it is. */
const STOP = new Set(
  'a an the of on in at by to be is will would who what which when does do did and or for with from vs v versus fc cf sc ac afc club cd sd ud the price prices market markets win wins winner end match game'.split(
    ' ',
  ),
);

/** The same coin, however it's written. */
const ALIASES: Record<string, string> = {
  btc: 'bitcoin',
  eth: 'ethereum',
  ether: 'ethereum',
  sol: 'solana',
  xrp: 'ripple',
  doge: 'dogecoin',
};

const UP = new Set([
  'up',
  'above',
  'over',
  'reach',
  'reaches',
  'hit',
  'higher',
  'high',
]);
const DOWN = new Set([
  'down',
  'below',
  'under',
  'dip',
  'dips',
  'lower',
  'low',
  'fall',
]);
const DRAW = new Set(['draw', 'tie', 'tied']);

const plain = (text: string) =>
  text
    .replace(/↑/g, ' up ')
    .replace(/↓/g, ' down ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * The numbers that pick a bet out ($120k, 62,000, 3.5%, 50 bps): money,
 * percentages and anything from 100 up but years. Days and small counts
 * stay words.
 */
export function numbersOf(text: string): number[] {
  const found = new Set<number>();
  const re =
    /(\$)?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k|m|bn|b|%|bps)?(?![a-z0-9])/gi;
  for (const [, dollar, digits, unit] of plain(text).matchAll(re)) {
    let n = Number(digits.replace(/,/g, ''));
    const u = unit?.toLowerCase();
    if (u === 'k') n *= 1e3;
    else if (u === 'm') n *= 1e6;
    else if (u === 'b' || u === 'bn') n *= 1e9;
    const year = !dollar && !u && Number.isInteger(n) && n >= 1900 && n <= 2100;
    if (dollar || u || (n >= 100 && !year)) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

/** The words that say which event or bet it is (aliases folded, numbers left to numbersOf). */
export function wordsOf(text: string): Set<string> {
  const words = plain(text)
    .replace(
      /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k|m|bn|b|%|bps)(?![a-z0-9])/g,
      ' ',
    )
    .replace(/\d{1,3}(?:,\d{3})+|\d+\.\d+/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => ALIASES[w] ?? w)
    .filter((w) => !STOP.has(w) && !(/^\d+$/.test(w) && Number(w) >= 100));
  return new Set(words);
}

/** How alike two sets of words are: shared over both (Dice), 0 to 1. */
const dice = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return (2 * shared) / (a.size + b.size);
};

const has = (words: Set<string>, group: Set<string>) =>
  [...words].some((w) => group.has(w));

const sameNumbers = (a: number[], b: number[]) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

/** Up or down ("above", "↑"), if it says. */
const directionOf = (words: Set<string>) =>
  has(words, UP) ? 'up' : has(words, DOWN) ? 'down' : null;

/** A match's two sides ("Sevilla FC vs. Real Racing Club"), past a league before a comma; null if it isn't one. */
export function sidesOf(title: string): [Set<string>, Set<string>] | null {
  const game = title.slice(title.lastIndexOf(',') + 1);
  const parts = game.split(/\s+(?:vs\.?|v\.?|versus|@)\s+/i);
  if (parts.length !== 2) return null;
  const [a, b] = parts.map(wordsOf);
  return a.size && b.size ? [a, b] : null;
}

/** Words many clubs' names share ("Real Madrid", "Real Racing Club"): not enough to say two teams are one. */
const CLUB = new Set(
  'real united city athletic atletico athletico sporting inter internacional deportivo olympique olympic borussia dynamo dinamo union rovers wanderers town county sc st saint san de del la le los las'.split(
    ' ',
  ),
);

/** Two teams' names share a word that names the team, not just the kind of club. */
const sameTeam = (a: Set<string>, b: Set<string>) => {
  const own = (s: Set<string>) => [...s].filter((w) => !CLUB.has(w));
  const ownA = own(a);
  const ownB = new Set(own(b));
  return ownA.length && ownB.size
    ? ownA.some((w) => ownB.has(w))
    : [...a].some((w) => b.has(w));
};

/**
 * Words to look an event up by on another venue: a game's teams (a
 * word that names each), else its title's words, a few.
 */
export function lookupOf(title: string): string {
  const sides = sidesOf(title);
  if (sides) {
    const name = (s: Set<string>) =>
      [...s].find((w) => !CLUB.has(w)) ?? [...s][0];
    return `${name(sides[0])} ${name(sides[1])}`;
  }
  return [...wordsOf(title)].slice(0, 5).join(' ');
}

const DAY = 86_400_000;

/** Ends within two days of each other (or one doesn't say). */
const endsTogether = (a: string | null, b: string | null) =>
  !a || !b || Math.abs(Date.parse(a) - Date.parse(b)) <= 2 * DAY;

/**
 * How likely two events are the same, 0 (not) to 1: a match by both
 * teams (each side sharing a word), else by the title's words, its
 * numbers the same. Ends more than two days apart: 0.
 */
export function eventScore(a: Event, b: Event): number {
  if (!endsTogether(a.endDate, b.endDate)) return 0;
  const sa = sidesOf(a.title);
  const sb = sidesOf(b.title);
  if (sa && sb) {
    const straight = sameTeam(sa[0], sb[0]) && sameTeam(sa[1], sb[1]);
    const crossed = sameTeam(sa[0], sb[1]) && sameTeam(sa[1], sb[0]);
    if (!straight && !crossed) return 0;
    return Math.max(0.75, dice(wordsOf(a.title), wordsOf(b.title)));
  }
  if (sa || sb) return 0;
  if (!sameNumbers(numbersOf(a.title), numbersOf(b.title))) return 0;
  const score = dice(wordsOf(a.title), wordsOf(b.title));
  return score >= 0.6 ? score : 0;
}

/** One bet in an event, as matched: its market and the words and numbers it's known by. */
interface Prop {
  market: Market;
  words: Set<string>;
  numbers: number[];
}

/** A market's name in its event: its own label, or its question. */
const nameOf = (m: Market) => m.label ?? m.question;

const propOf = (market: Market): Prop => ({
  market,
  words: wordsOf(nameOf(market)),
  numbers: numbersOf(nameOf(market)),
});

/** A Yes/No market (or Up/Down, Up being Yes): its sides line up by position. */
export const isBinary = (m: Market) =>
  m.outcomes.length === 2 &&
  m.outcomes.every((o) => /^(yes|no|up|down)$/i.test(o.name.trim()));

/** Both Yes/No, or the same named sides (teams): otherwise their sides aren't the same bets. */
const sameShape = (a: Market, b: Market) => {
  if (isBinary(a) || isBinary(b)) return isBinary(a) && isBinary(b);
  const names = (m: Market) =>
    m.outcomes
      .map((o) => o.name.trim().toLowerCase())
      .sort()
      .join('|');
  return names(a) === names(b);
};

/**
 * How likely two markets are the same bet, 0 to 1: the same numbers, the
 * same direction, both a draw or neither, then their words. A draw's
 * label names the match ("Draw (Sevilla vs Racing)"): a draw is a draw.
 */
export function propScore(a: Market, b: Market): number {
  if (!sameShape(a, b)) return 0;
  const pa = propOf(a);
  const pb = propOf(b);
  if (!sameNumbers(pa.numbers, pb.numbers)) return 0;
  if (directionOf(pa.words) !== directionOf(pb.words)) return 0;
  const drawA = has(pa.words, DRAW);
  if (drawA !== has(pb.words, DRAW)) return 0;
  if (drawA) return 1;
  if (pa.numbers.length && pa.words.size <= 1 && pb.words.size <= 1) return 1;
  return dice(pa.words, pb.words);
}

/** Pairs from two lists, best first, each used once, at least `min` alike. */
export function pairUp<A, B>(
  as: A[],
  bs: B[],
  score: (a: A, b: B) => number,
  min: number,
): [A, B, number][] {
  const all = as.flatMap((a, i) =>
    bs.map((b, j) => ({ i, j, s: score(a, b) })),
  );
  all.sort((x, y) => y.s - x.s);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const pairs: [A, B, number][] = [];
  for (const { i, j, s } of all) {
    if (s < min) break;
    if (usedA.has(i) || usedB.has(j)) continue;
    usedA.add(i);
    usedB.add(j);
    pairs.push([as[i], bs[j], s]);
  }
  return pairs;
}

/**
 * The same bets in two matched events. Events of one market each (a
 * single question) pair as they are when their numbers agree.
 */
export function matchMarkets(a: Event, b: Event): [Market, Market][] {
  if (a.markets.length === 1 && b.markets.length === 1) {
    const [ma] = a.markets;
    const [mb] = b.markets;
    const same =
      sameShape(ma, mb) &&
      (sameNumbers(numbersOf(ma.question), numbersOf(mb.question)) ||
        propScore(ma, mb) > 0);
    return same ? [[ma, mb]] : [];
  }
  return pairUp(a.markets, b.markets, propScore, 0.5).map(([x, y]) => [x, y]);
}

/**
 * The events found on each venue, grouped where they're the same event:
 * each venue in turn, its events not yet grouped, with the likeliest of
 * each later venue's. A group of one is an event only that venue has.
 */
export function groupEvents<E extends Event>(byVenue: E[][]): E[][] {
  const grouped = byVenue.map(() => new Set<number>());
  const groups: E[][] = [];
  byVenue.forEach((events, v) => {
    events.forEach((event, i) => {
      if (grouped[v].has(i)) return;
      grouped[v].add(i);
      const group = [event];
      for (let w = v + 1; w < byVenue.length; w++) {
        let best = -1;
        let bestScore = 0;
        byVenue[w].forEach((other, j) => {
          if (grouped[w].has(j)) return;
          const s = eventScore(event, other);
          if (s > bestScore) {
            best = j;
            bestScore = s;
          }
        });
        if (best >= 0) {
          grouped[w].add(best);
          group.push(byVenue[w][best]);
        }
      }
      groups.push(group);
    });
  });
  return groups;
}
