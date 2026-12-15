import type { Integration } from '../integration.js';

/**
 * Hyperliquid: perpetuals (long and short, with leverage) on crypto, and on
 * builder exchanges commodities, stocks and FX (xyz:GOLD…), from the
 * user's Privy wallet's Hyperliquid account. makbots trades with a key of
 * its own the wallet approves, which can't withdraw. Every new position
 * waits for the user's approval and must fit the rules they set for the
 * agent; closing, TP/SL and cancelling don't wait (they reduce risk).
 */
export const HYPERLIQUID = {
  key: 'hyperliquid',
  name: 'Hyperliquid',
  category: 'dapp',
  chains: ['base', 'arbitrum', 'optimism', 'ethereum', 'polygon'],
  provider: 'privy',
  scopes: [],
  about:
    "perpetuals on Hyperliquid from the user's Privy wallet's account: long or short with leverage on crypto (BTC, ETH, SOL…) and, on builder exchanges, commodities, stocks and FX (xyz:GOLD, xyz:TSLA…); market or limit entries with take profit and stop loss; USDC deposited from the wallet on Base, Arbitrum, Optimism, Ethereum or Polygon through Circle's CCTP, and withdrawn back to any of them. Each new position needs the user's approval and must fit the trading rules they set for the agent",
  permissions: [
    {
      key: 'read',
      label: 'See markets, your account and positions',
      tools: [
        'hyperliquid_markets',
        'hyperliquid_order_book',
        'hyperliquid_account',
      ],
    },
    {
      key: 'trade',
      label:
        'Open positions with your approval each time, within your rules; close them, set take profit and stop loss, and cancel orders',
      tools: [
        'hyperliquid_open_position',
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
