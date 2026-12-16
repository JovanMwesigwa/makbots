import type { Integration } from '../integration.js';

/**
 * Polymarket: prediction markets (elections, rates, sports, launches…).
 * Agents find markets and their odds and read their history; paper bets
 * fill at the real order book and are settled in code when the market is
 * decided. Live bets go from the user's own Polymarket account (their
 * Builder API key, a Deposit Wallet their Privy wallet signs for), within
 * the betting rules they set for the agent: on autopilot (the default) or
 * with their approval each time. Selling never waits.
 */
export const POLYMARKET = {
  key: 'polymarket',
  name: 'Polymarket',
  category: 'dapp',
  chains: ['polygon'],
  provider: 'privy',
  scopes: [],
  about:
    "prediction markets on Polymarket: open markets about a topic (elections, central banks, sports, crypto, launches…) with their odds (each outcome's price is the chance the market gives it), an outcome's price history, paper bets filled at the real order book and settled when the market is decided, and live bets from the user's own Polymarket account (paid in pUSD from its Deposit Wallet), within the betting rules the user set for the agent: on autopilot the agent bets on its own within them, or the user approves each one. Winning shares are redeemed when the market is decided. Funds are added from the Privy wallet's USDC on Base, Arbitrum, Polygon or Optimism through Polymarket's bridge",
  permissions: [
    {
      key: 'read',
      label: 'See prediction markets, their odds and history',
      tools: [
        'polymarket_search',
        'polymarket_opportunities',
        'polymarket_market',
      ],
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
    {
      key: 'trade',
      label:
        'Place real bets within your rules (on autopilot, or with your approval each time), and sell them',
      tools: [
        'polymarket_account',
        'polymarket_bet',
        'polymarket_sell',
        'polymarket_set_rules',
      ],
      requires: ['read'],
    },
    {
      key: 'funds',
      label: 'Add USDC from your wallet with your approval each time',
      tools: ['polymarket_deposit'],
      requires: ['read'],
    },
  ],
} as const satisfies Integration;
