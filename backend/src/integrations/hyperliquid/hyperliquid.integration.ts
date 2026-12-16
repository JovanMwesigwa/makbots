import type { Integration } from '../integration.js';

/**
 * Hyperliquid: perpetuals (long and short, with leverage) on crypto, and on
 * builder exchanges commodities, stocks and FX (xyz:GOLD…), from the
 * user's Privy wallet's Hyperliquid account. makbots trades with a key of
 * its own the wallet approves, which can't withdraw. Every new position
 * must fit the rules the user set for the agent; on autopilot (the
 * default) it opens at once, else it waits for their approval. Strategies
 * (price triggers) run in code. Closing, TP/SL and cancelling never wait.
 */
export const HYPERLIQUID = {
  key: 'hyperliquid',
  name: 'Hyperliquid',
  category: 'dapp',
  chains: ['base', 'arbitrum', 'optimism', 'ethereum', 'polygon'],
  provider: 'privy',
  scopes: [],
  about:
    "perpetuals on Hyperliquid from the user's Privy wallet's account: long or short with leverage on crypto (BTC, ETH, SOL…) and, on builder exchanges, commodities, stocks and FX (xyz:GOLD, xyz:TSLA…); market or limit entries with take profit and stop loss; strategies that open a position when the price crosses a level, with trailing stops, live or on paper; USDC deposited from the wallet on Base, Arbitrum, Optimism, Ethereum or Polygon through Circle's CCTP, and withdrawn back to any of them. Each new position and strategy must fit the trading rules the user set for the agent: on autopilot (the default) the agent acts on its own within them, or the user approves each one",
  permissions: [
    {
      key: 'read',
      label:
        'See markets, price history and trade ideas, your account and positions',
      tools: [
        'hyperliquid_markets',
        'hyperliquid_candles',
        'hyperliquid_find_ideas',
        'hyperliquid_opportunities',
        'hyperliquid_order_book',
        'hyperliquid_account',
      ],
    },
    {
      key: 'trade',
      label:
        'Open positions and run strategies within your rules (on autopilot, or with your approval each time); close them, set take profit and stop loss, and cancel orders',
      tools: [
        'hyperliquid_open_position',
        'hyperliquid_create_strategy',
        'hyperliquid_strategies',
        'hyperliquid_cancel_strategy',
        'hyperliquid_set_tpsl',
        'hyperliquid_close_position',
        'hyperliquid_close_all',
        'hyperliquid_cancel_order',
        'hyperliquid_set_rules',
      ],
      requires: ['read'],
    },
    {
      key: 'funds',
      label: 'Deposit and withdraw USDC with your approval each time',
      tools: ['hyperliquid_deposit', 'hyperliquid_withdraw'],
      requires: ['read'],
    },
  ],
} as const satisfies Integration;
