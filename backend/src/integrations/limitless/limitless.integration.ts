import type { Integration } from '../integration.js';
import { PREDICTION_PERMISSIONS } from '../predictions/prediction-permissions.js';

/**
 * Limitless: prediction markets on Base (crypto, sports, politics,
 * finance). Agents find markets and their odds and read their history;
 * paper bets fill at Limitless's real order book and are settled in code
 * when the market is decided. Live bets go from the user's own Limitless
 * account (made by makbots as a Limitless partner, for their Privy wallet,
 * which signs each bet and holds the USDC on Base), within the betting
 * rules they set for the agent. Its tools are the shared prediction_* ones
 * (../predictions), with venue "limitless".
 */
export const LIMITLESS = {
  key: 'limitless',
  name: 'Limitless',
  category: 'dapp',
  chains: ['base'],
  provider: 'privy',
  scopes: [],
  about:
    "prediction markets on Limitless (on Base): open markets about crypto prices, football matches and other sports, politics and finance, with their odds (each outcome's price is the chance the market gives it), an outcome's price history, paper bets filled at Limitless's real order book and settled when the market is decided, and live bets from the user's own Limitless account (paid in USDC from their Privy wallet on Base), within the betting rules the user set for the agent: on autopilot the agent bets on its own within them, or the user approves each one. Winning shares are redeemed when the market is decided",
  permissions: [
    {
      key: 'read',
      label: 'See prediction markets, their odds and history',
      tools: [...PREDICTION_PERMISSIONS.read],
    },
    {
      key: 'paper',
      label:
        'Place and sell paper bets when you ask (no money moves), and see them',
      tools: [...PREDICTION_PERMISSIONS.paper],
      requires: ['read'],
    },
    {
      key: 'trade',
      label:
        'Place real bets within your rules (on autopilot, or with your approval each time), and sell them',
      tools: [...PREDICTION_PERMISSIONS.trade],
      requires: ['read'],
    },
  ],
} as const satisfies Integration;
