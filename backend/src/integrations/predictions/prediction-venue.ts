import type { BookLevel, Event, Market } from './prediction-markets.js';

/**
 * A prediction market venue (Polymarket, Limitless, Kalshi…) as makbots
 * uses it. A venue maps its own API to makbots' markets
 * (prediction-markets.ts); everything else is shared, written once in
 * ../predictions: the agent's tools (prediction_*), paper bets filled at
 * the venue's real order book, positions, settling decided bets, betting
 * rules and approvals, the bet cards and the Bets panel.
 *
 * A new venue (see ../limitless for a read-only and paper one):
 * 1. implement this in the venue's own module, which exports it (market
 *    data; `live` once its real bets work);
 * 2. import that module in predictions.module.ts and add the venue to
 *    PREDICTION_VENUES there;
 * 3. add its key to PREDICTION_VENUE_KEYS and give it an Integration
 *    (registry.ts) whose permissions list PREDICTION_PERMISSIONS
 *    (prediction-permissions.ts): read and paper, trade and funds once live;
 * 4. on the client, its app in apps-catalog.tsx and its key in
 *    PREDICTION_VENUES (prediction-center.tsx).
 */
export interface PredictionVenue {
  /** Its key, as positions, rules and grants store it, and its integration's key: "polymarket". */
  readonly key: string;
  /** As people say it: "Polymarket". */
  readonly name: string;
  /** The categories it can list the most traded markets in (a subset of PREDICTION_CATEGORIES). */
  readonly categories: readonly PredictionCategory[];
  /** What a market id looks like here, for the agent: 'a number, e.g. "516710"'. */
  readonly marketIdHint: string;

  /** Open events about a topic, busiest first (closed ones and those without open markets left out). */
  search(query: string, limit: number): Promise<Event[]>;
  /** The most traded open events now, in a category if given (one of `categories`). */
  trending(limit: number, category?: PredictionCategory): Promise<Event[]>;
  /** One market, decided or not (its `payouts` once decided). Throws a ToolInputError for an id it doesn't have. */
  market(id: string): Promise<Market>;
  /** An outcome's order book now: what buyers bid and sellers ask for its shares. */
  book(ref: OutcomeRef): Promise<OrderBook>;
  /** An outcome's price over a range, oldest first. */
  history(ref: OutcomeRef, range: HistoryRange): Promise<PricePoint[]>;

  /** Links to it on the venue's site. */
  marketLink(market: { id: string; slug: string | null }): string;
  eventLink(event: { id: string; slug: string | null }): string;

  /** Real bets from the user's own account; absent until the venue supports them. */
  readonly live?: LiveVenue;
}

/** An outcome of a market, as a position or a bet names it. */
export interface OutcomeRef {
  marketId: string;
  /** "Yes", "No" or a named outcome. */
  outcome: string;
  /** The venue's id for the outcome's shares (Outcome.tokenId). */
  tokenId: string;
}

export interface OrderBook {
  bids: BookLevel[];
  asks: BookLevel[];
}

export interface PricePoint {
  /** Unix seconds. */
  timestamp: number;
  price: number;
}

export type HistoryRange = '1d' | '1w' | '1m' | 'max';
export const HISTORY_RANGES: HistoryRange[] = ['1d', '1w', '1m', 'max'];

/** The categories prediction markets can be listed in, across venues. */
export const PREDICTION_CATEGORIES = [
  'sports',
  'crypto',
  'politics',
  'tech',
  'commodities',
  'weather',
  'finance',
] as const;
export type PredictionCategory = (typeof PREDICTION_CATEGORIES)[number];

/**
 * Real bets on a venue, from the user's own account there. The shared core
 * (prediction-live.ts) checks each bet against the agent's rules and the
 * book, records positions, sells and settles them; this places the orders
 * and moves the money.
 */
export interface LiveVenue {
  /** The smallest live bet, in USD. */
  readonly minBetUsd: number;
  /** Where bets are paid from, in words: "the Polymarket account". */
  readonly fundsWords: string;
  /** What they're paid in: "pUSD", "USDC". */
  readonly fundsSymbol: string;
  /** How the user adds funds, in words, for when there isn't enough. */
  readonly fundHint: string;
  /** Orders are in steps of this many shares (0.01): less is dust, left alone. */
  readonly shareStep: number;

  /** The user's account, signed in and ready to trade, or a ToolInputError in words (not connected, a region it refuses…). */
  open(userId: string): Promise<LiveAccount>;
  /** The account as the agent and the app see it (never keys). */
  view(userId: string): Promise<unknown>;
  /** Adding funds, where the venue supports it from the user's wallet. */
  readonly deposits?: LiveDeposits;
}

/** An open account on a venue: its balance, orders and redeeming winnings. */
export interface LiveAccount {
  /** What bets can be paid from now, in USD. */
  balanceUsd(): Promise<number>;
  /** A market buy of `usd` dollars of an outcome, at most `maxPrice` a share. */
  buy(order: {
    market: Market;
    outcome: Market['outcomes'][number];
    usd: number;
    maxPrice: number;
  }): Promise<LiveFill>;
  /** A market sale of `shares`, at least `minPrice` a share. */
  sell(order: {
    marketId: string;
    tokenId: string;
    shares: number;
    minPrice: number;
  }): Promise<LiveFill>;
  /** Redeems every paying share of a decided market: the transaction, or null when there was nothing to redeem. */
  redeem(market: Market): Promise<string | null>;
}

/** What an order filled: shares, for this many dollars. */
export interface LiveFill {
  shares: number;
  usd: number;
}

/** Adding funds to the venue from the user's wallet, with their approval each time. */
export interface LiveDeposits {
  /** The networks funds can come from. */
  readonly networks: readonly string[];
  /** The approval card for a deposit, or a ToolInputError in words. */
  review(
    userId: string,
    agentId: string,
    amount: string,
    from?: string,
  ): Promise<{ input: object; title: string; detail: string }>;
  /** Sends an approved deposit. */
  send(userId: string, agentId: string, approved: object): Promise<unknown>;
}
