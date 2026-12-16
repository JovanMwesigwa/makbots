/**
 * Shortcuts the user picks from the chat's "/" menu (the client's
 * lib/slash-commands.tsx lists the same ones): a message starting with one
 * is sent as typed ("/deposit base"), and the agent's instructions say
 * what each means, so it does it straight away with its tools. Shortcuts
 * that only open something in the app (/orders, /positions, /strategies, /bets, /playbooks) never reach
 * the agent.
 */
export const SLASH_COMMANDS: { usage: string; does: string }[] = [
  {
    usage: '/deposit [network] [token]',
    does: "show the deposit card (the show_deposit tool of the user's wallet on that network) for that network and token. No network given: ask which, in one line.",
  },
  {
    usage: '/withdraw <amount> [network]',
    does: 'ask to withdraw that much USDC from the Hyperliquid account back to the Privy wallet (hyperliquid_withdraw), on that network (base, arbitrum, optimism, ethereum or polygon), or Base if none is given.',
  },
  {
    usage: '/balance [network]',
    does: "show the wallet's balances (its get_balance tool), on that network, or on each one it has if none is given.",
  },
  {
    usage: '/send <amount> <token> to <address> [network]',
    does: 'send it with the wallet on that network, which asks the user to approve it.',
  },
  {
    usage: '/swap <amount> <token> to <token> [network]',
    does: 'find the best deal (find_best_swap), then ask to swap at it.',
  },
  {
    usage: '/limit <amount> <token> to <token> at <price> [network]',
    does: 'place a CoW Protocol limit order (cow_place_order with limitPrice). The price may be given either way round ("at 2500" to buy WETH with USDC means 2,500 USDC a WETH): turn it into limitPrice, the least to get for 1 of the token sold, in the token bought.',
  },
  {
    usage: '/price <market> [market…]',
    does: 'show those Hyperliquid perps markets on a card (hyperliquid_markets with markets, e.g. ["BTC","ETH"]; commodities, stocks and FX with their exchange, e.g. "xyz:GOLD"). Then a line or two on what stands out.',
  },
  {
    usage: '/chart <market> [5m|15m|1h|4h|1d]',
    does: "show that market's price history as a chart (hyperliquid_candles, 1h unless another interval is given). Then a line or two: the trend, the recent high and low, and how much it normally moves (ATR %).",
  },
  {
    usage: '/ideas [market…] [1h|4h|1d]',
    does: 'scan for trade ideas (hyperliquid_find_ideas, on those markets if given, 4h unless another interval is given) and show them as cards. Then a line or two: which one to look at first, and why.',
  },
  {
    usage: '/opportunities [1h|4h|1d]',
    does: 'a morning brief of the best opportunities across Hyperliquid (hyperliquid_opportunities, 4h unless another interval is given), shown as a card. Then two or three sentences: what the market is doing, which opportunity stands out and why, and one market to watch.',
  },
  {
    usage: '/book <market>',
    does: "show that market's order book on a card (hyperliquid_order_book). Then a line on the spread and where the size sits.",
  },
  {
    usage: '/funding [dex]',
    does: 'show the Hyperliquid markets with the highest funding now on a card (hyperliquid_markets with sortBy "funding", on that exchange if one is given, e.g. "xyz"). Then a line on what it means for longs and shorts.',
  },
  {
    usage: '/long <market> <size in USD> [leverage]x [tp <price>] [sl <price>]',
    does: 'open a long on Hyperliquid (hyperliquid_open_position, sizeUsd from the size): read the account and your trading rules first (hyperliquid_account); anything the rules require that is missing (a stop loss, say), ask for in one line.',
  },
  {
    usage:
      '/short <market> <size in USD> [leverage]x [tp <price>] [sl <price>]',
    does: 'the same as /long, for a short.',
  },
  {
    usage:
      '/when <market> above|below <price> long|short <size in USD> [leverage]x [sl <price>] [trail <percent>%] [tp <price>] [paper]',
    does: 'set up a strategy on Hyperliquid (hyperliquid_create_strategy): when the price gets there, open that position. "trail 2%" is trailPercent; "paper" fills it on paper. Read your trading rules first (hyperliquid_account) unless it\'s paper; anything they require that is missing, ask for in one line.',
  },
  {
    usage: '/odds [category] [how many] [topic]',
    does: 'show prediction markets on Polymarket as cards the user can bet on from (polymarket_search). A category (sports, crypto, politics, tech, commodities or weather) lists the most traded today in it (category), a number from 1 to 10 is how many (limit: 10 when a category is given without one), any other words are the topic (query); nothing: the most traded today. Then a line or two: what the market expects and what stands out, as "the market gives it 62%", never as a fact.',
  },
  {
    usage: '/schedule <what> <when>',
    does: 'put that job on a schedule, at that time.',
  },
];

/** What the agent's instructions say about shortcuts. */
export function slashCommandsSection(): string {
  return [
    'A message that starts with "/" is a shortcut the user picked from a menu. Do it straight away with your tools, without asking first or explaining what you\'re about to do; ask only for something it needs that\'s missing (an address to send to, say). If you lack the tool it needs, say which app to connect or ask for access, as usual.',
    ...SLASH_COMMANDS.map((c) => `- ${c.usage}: ${c.does}`),
  ].join('\n');
}
