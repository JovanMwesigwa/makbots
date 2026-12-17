import {
  PREDICTION_VENUE_KEYS,
  PREDICTION_VENUE_NAMES,
} from '../integrations/predictions/prediction-permissions.js';

/**
 * Shortcuts the user picks from the chat's "/" menu (the client's
 * lib/slash-commands.tsx lists the same ones): a message starting with one
 * is sent as typed ("/deposit base"), and the agent's instructions say
 * what each means, so it does it straight away with its tools. Shortcuts
 * that only open something in the app (/orders, /positions, /strategies, /bets, /playbooks) never reach
 * the agent.
 */
/** The platforms a prediction shortcut can name first: "polymarket or limitless". */
const PLATFORM_WORDS = PREDICTION_VENUE_KEYS.join(' or ');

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
    usage:
      '/opportunities predictions [platform] [category or topic] [how many]',
    does: `a brief of the prediction markets worth a look today on every prediction venue the agent has (${PREDICTION_VENUE_NAMES}), or the one named (venue) (prediction_opportunities: a category (sports, crypto, politics, finance, tech, commodities or weather) is category, any other words are the topic (query); 5 unless a number from 1 to 10 is given), shown as cards with why each was picked. A platform named first (${PLATFORM_WORDS}) is venue: that platform only, even if the agent has others. Then two or three sentences: which stands out and why, with odds as "the market gives it 62%", never as facts.`,
  },
  {
    usage: '/opportunities [perps] [market…] [1h|4h|1d]',
    does: 'a morning brief of the best opportunities on Hyperliquid (hyperliquid_opportunities, 4h unless another interval is given; with markets named, e.g. "/opportunities perps BTC ETH", on just those: markets ["BTC","ETH"]), shown as a card. Then two or three sentences: what the market is doing, which opportunity stands out and why, and one market to watch.',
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
    usage: '/odds [platform] [category] [how many] [topic]',
    does: `show prediction markets on every prediction venue the agent has (${PREDICTION_VENUE_NAMES}), or the one named (venue), as cards the user can bet on from (prediction_search). A category (sports, crypto, politics, finance, tech, commodities or weather) lists the most traded today in it (category), a number from 1 to 10 is how many (limit: 10 when a category is given without one), any other words are the topic (query); nothing: the most traded today. A platform named first (${PLATFORM_WORDS}) is venue: that platform only, even if the agent has others. Then a line or two: what the market expects and what stands out, as "the market gives it 62%", never as a fact.`,
  },
  // Comparing needs two platforms: off while there's one (LIMITLESS_ON).
  ...(PREDICTION_VENUE_KEYS.length > 1
    ? [
        {
          usage: '/compare <topic or category>',
          does: "compare the same prediction markets across the platforms the agent has (prediction_compare: a category (sports, crypto, politics, finance, tech, commodities or weather) is category, any other words are the topic (query)), shown on a card the user can bet from at the best price. Then a line or two: where the odds differ most, and whether the markets' rules match (another price source or cutoff makes them different bets).",
        },
      ]
    : []),
  {
    usage: '/trending [perps|predictions [platform]] [how many]',
    does: `what is trending today, as cards. "perps": the Hyperliquid markets moving most in 24 hours (hyperliquid_markets with sortBy "change" and limit). "predictions": the most traded prediction markets today (prediction_search with no query, and limit; a platform after "predictions" (${PLATFORM_WORDS}) is venue). Neither: both, perps first. A number from 1 to 10 is how many of each (5 if none). Then a line or two: what stands out across them, with prediction odds as "the market gives it 62%", never as a fact. Skip a side whose app isn't connected, and say which app would show it.`,
  },
  {
    usage: '/automate [what]',
    does: 'turn a trading idea into a playbook that runs on its own: read playbook_catalog, pick the trading playbook (category "trade") that fits what was said, or what this chat just traded, bet on or looked at, and offer it filled in with playbook_offer. Nothing said and nothing to go on: ask in one line what to automate (a market to trade, a topic to bet on), naming two or three of the trading playbooks.',
  },
  {
    usage: '/schedule <what> <when>',
    does: 'put that job on a schedule, at that time.',
  },
];

const HYPERLIQUID = ['hyperliquid_'];
const PREDICTIONS = ['prediction_'];

/**
 * The tools a shortcut may use (by name prefix), so a "/ideas SOL" sent
 * in a chat that was about prediction markets reads Hyperliquid alone,
 * not the prediction markets as well. Null: a shortcut that isn't narrowed (wallet
 * ones, /schedule), or not a shortcut.
 */
export function slashToolPrefixes(text: string): string[] | null {
  const [command, ...args] = text.trim().toLowerCase().split(/\s+/);
  const has = (word: string) => args.includes(word);
  switch (command) {
    case '/odds':
    case '/compare':
      return PREDICTIONS;
    case '/trending':
      return has('perps') && !has('predictions')
        ? HYPERLIQUID
        : has('predictions') && !has('perps')
          ? PREDICTIONS
          : [...HYPERLIQUID, ...PREDICTIONS];
    case '/opportunities':
      return has('predictions') || has('prediction')
        ? PREDICTIONS
        : HYPERLIQUID;
    case '/price':
    case '/chart':
    case '/ideas':
    case '/book':
    case '/funding':
    case '/long':
    case '/short':
    case '/when':
    case '/withdraw':
      return HYPERLIQUID;
    case '/automate':
      return ['playbook_'];
    default:
      return null;
  }
}

/** What the agent's instructions say about shortcuts. */
export function slashCommandsSection(): string {
  return [
    'A message that starts with "/" is a shortcut the user picked from a menu. Do it straight away with your tools, without asking first or explaining what you\'re about to do; ask only for something it needs that\'s missing (an address to send to, say). A shortcut is about itself alone: do just what it says, not what the chat was about before it (a "/ideas SOL" after talk of prediction markets is about Hyperliquid only). If you lack the tool it needs, say which app to connect or ask for access, as usual.',
    ...SLASH_COMMANDS.map((c) => `- ${c.usage}: ${c.does}`),
  ].join('\n');
}
