import type { Integration } from '../integration.js';

/**
 * Polymarket: prediction markets (elections, rates, sports, launches…),
 * read-only and on paper for now. Agents find markets and their odds and
 * read their history; paper bets fill at the real order book and are
 * settled in code when the market is decided. No money moves. It goes
 * through the user's Privy wallet (Polygon), which live bets will use.
 */
export const POLYMARKET = {
  key: 'polymarket',
  name: 'Polymarket',
  category: 'dapp',
  chains: ['polygon'],
  provider: 'privy',
  scopes: [],
  about:
    "prediction markets on Polymarket: open markets about a topic (elections, central banks, sports, crypto, launches…) with their odds (each outcome's price is the chance the market gives it), an outcome's price history, and paper bets filled at the real order book and settled when the market is decided. Read-only and paper only: no money moves",
  permissions: [
    {
      key: 'read',
      label: 'See prediction markets, their odds and history',
      tools: ['polymarket_search', 'polymarket_market'],
    },
    {
      key: 'paper',
      label:
        'Place and sell paper bets when you ask (no money moves), and see them',
      tools: [
        'polymarket_paper_buy',
        'polymarket_paper_sell',
        'polymarket_positions',
      ],
      requires: ['read'],
    },
  ],
} as const satisfies Integration;
