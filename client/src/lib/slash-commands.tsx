/**
 * The chat's "/" shortcuts (the backend's conversations/slash-commands.ts
 * says what each means to the agent). Agent commands are sent as typed
 * ("/deposit base USDC"); app commands only open something here and are
 * never sent.
 */

import { LIMITLESS_ON } from "@/lib/prediction-platforms"
import {
  ActivityIcon,
  ArrowDownToLineIcon,
  ArrowLeftRightIcon,
  BookOpenIcon,
  RepeatIcon,
  BookTextIcon,
  BrainIcon,
  HistoryIcon,
  CalendarClockIcon,
  ChartCandlestickIcon,
  ChartLineIcon,
  LightbulbIcon,
  VoteIcon,
  SunriseIcon,
  ChartNoAxesColumnIcon,
  PercentIcon,
  QrCodeIcon,
  ReceiptTextIcon,
  SendIcon,
  SquarePenIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
  BitcoinIcon,
  CloudSunIcon,
  CpuIcon,
  FlameIcon,
  GemIcon,
  LandmarkIcon,
  TicketIcon,
  TrophyIcon,
  ZapIcon,
} from "lucide-react"

import { AppMark } from "@/components/apps/apps-catalog"
import { ChainLogo } from "@/components/apps/crypto-logos"
import type { PromptCommand } from "@/components/kokonutui/ai-prompt"
import type { PerpMarket } from "@/lib/api/types"

const NETWORKS: [id: string, label: string][] = [
  ["base", "Base"],
  ["ethereum", "Ethereum"],
  ["solana", "Solana"],
  ["arbitrum", "Arbitrum"],
  ["optimism", "Optimism"],
  ["polygon", "Polygon"],
  ["celo", "Celo"],
]

const networkOptions: PromptCommand[] = NETWORKS.map(([id, label]) => ({
  id,
  label: id,
  description: label,
  icon: <ChainLogo family={id} className="size-4" />,
}))

/** What the app does itself for its shortcuts, in this chat's pane. */
export interface SlashActions {
  newChat: () => void
  showOrders: () => void
  showPositions: () => void
  showStrategies: () => void
  showBets: () => void
  showPlaybooks: () => void
  showMemory: () => void
  showHistory: () => void
}

const MARKETS: [id: string, label: string][] = [
  ["BTC", "Bitcoin"],
  ["ETH", "Ether"],
  ["SOL", "Solana"],
  ["HYPE", "Hyperliquid"],
  ["xyz:GOLD", "Gold"],
  ["xyz:SILVER", "Silver"],
  ["xyz:TSLA", "Tesla"],
  ["xyz:ANT", "Anthropic"],
]

const marketOptions: PromptCommand[] = MARKETS.map(([id, label]) => ({
  id,
  label: id,
  description: label,
  icon: <ChartCandlestickIcon />,
}))

const WALLET = "Wallet"
const TRADING = "Trading"
const PREDICTIONS = "Prediction markets"
const AGENT = "This agent"

/** The trading playbooks /automate offers first (the backend's trading-playbooks.ts), with what to watch. */
const AUTOMATE_PLAYBOOKS: PromptCommand[] = [
  { id: "digest", label: "opportunity digest", hint: "<morning|noon|evening> <category>", description: "The best trade opportunities, at the times you pick", icon: <LightbulbIcon />, example: "/automate opportunity digest morning evening crypto" },
  { id: "trend", label: "trend rider", hint: "<market>", description: "Go with a market's trend when it turns", icon: <TrendingUpIcon />, example: "/automate trend rider BTC" },
  { id: "funding", label: "funding harvester", hint: "<market>", description: "Take the side funding pays when it's crowded", icon: <PercentIcon />, example: "/automate funding harvester ETH" },
  { id: "move", label: "big move", hint: "<market>", description: "Ride or fade a market's big moves", icon: <ActivityIcon />, example: "/automate big move SOL" },
  { id: "desk", label: "daily perps desk", hint: "<markets>", description: "Each morning, act on the best setup", icon: <SunriseIcon />, example: "/automate daily perps desk BTC ETH" },
  { id: "odds-mover", label: "odds mover", hint: "<topic>", description: "Bet when odds jump on a topic", icon: <VoteIcon />, example: "/automate odds mover Fed rates" },
  { id: "value", label: "value hunter", hint: "<topic>", description: "Look for mispriced odds every few hours", icon: <GemIcon />, example: "/automate value hunter Premier League" },
  { id: "closing", label: "closing soon", hint: "<topic>", description: "A last look at markets about to be decided", icon: <TicketIcon />, example: "/automate closing soon elections" },
].map((c) => ({ ...c, group: "Trading playbooks" }))

/** Prediction markets' categories for /odds: the most traded today in each (the backend's PREDICTION_CATEGORIES). */
const ODDS_CATEGORIES: PromptCommand[] = [
  { id: "sports", label: "sports", description: "Games and matches", icon: <TrophyIcon /> },
  { id: "crypto", label: "crypto", description: "Bitcoin, Ether and other coins' prices", icon: <BitcoinIcon /> },
  { id: "politics", label: "politics", description: "Elections, leaders and policy", icon: <LandmarkIcon /> },
  { id: "tech", label: "tech", description: "AI, companies and launches", icon: <CpuIcon /> },
  { id: "commodities", label: "commodities", description: "Gold, oil and other commodities", icon: <GemIcon /> },
  { id: "weather", label: "weather", description: "Temperatures in cities around the world", icon: <CloudSunIcon /> },
  { id: "finance", label: "finance", description: "Stocks, rates and the economy", icon: <ChartLineIcon /> },
].map((c) => ({ ...c, hint: "[1-10]", example: `/odds ${c.label} 10`, group: "Categories" }))

/**
 * The prediction market platforms, to pick one for a command (only its
 * markets, even if the agent has others), each by its logo and name, with
 * the categories it has. The backend's prediction venues.
 */
const ALL_PLATFORMS: { id: string; name: string; about: string; categories: string[] }[] = [
  {
    id: "polymarket",
    name: "Polymarket",
    about: "practice and live bets",
    categories: ["sports", "crypto", "politics", "tech", "commodities", "weather", "finance"],
  },
  { id: "limitless", name: "Limitless", about: "practice and live bets, on Base", categories: ["sports", "crypto", "politics", "finance"] },
]
const PLATFORMS = ALL_PLATFORMS.filter((p) => LIMITLESS_ON || p.id !== "limitless")
/** "[platform] " in a hint, when there's more than one to pick. */
const PLATFORM_HINT = PLATFORMS.length > 1 ? "[platform] " : ""

/**
 * Each platform as an option after `command` ("/odds limitless"), its
 * categories next unless `alone`: shown by its logo and name, so it's
 * clear which platform's markets will come back.
 */
function platformOptions(command: string, alone = false): PromptCommand[] {
  // One platform: nothing to pick.
  if (PLATFORMS.length < 2) return []
  return PLATFORMS.map((p) => ({
    id: p.id,
    label: p.id,
    hint: alone ? "[1-10]" : "[category] [1-10] or [topic]",
    title: p.name,
    description: `Only ${p.name}'s markets · ${p.about}`,
    keywords: [p.name],
    example: alone ? `${command} ${p.id} 5` : `${command} ${p.id} ${p.categories[0]}`,
    icon: <AppMark appKey={p.id} className="size-4" />,
    group: "Platform",
    ...(!alone && {
      options: ODDS_CATEGORIES.filter((c) => p.categories.includes(c.id)).map((c) => ({
        ...c,
        example: `${command} ${p.id} ${c.label}`,
      })),
    }),
  }))
}

/** What /trending can show: Hyperliquid's biggest movers, Polymarket's most traded, or both. */
const TRENDING: PromptCommand[] = [
  { id: "perps", label: "perps", description: "Hyperliquid's biggest movers today", icon: <ChartCandlestickIcon /> },
  {
    id: "predictions",
    label: "predictions",
    description: "Prediction markets' most traded today",
    icon: <VoteIcon />,
    options: platformOptions("/trending predictions", true),
  },
].map((c) => ({ ...c, hint: c.id === "predictions" ? `${PLATFORM_HINT}[1-10]` : "[1-10]", example: `/trending ${c.label} 5`, group: "Trending" }))

/**
 * Which /opportunities brief: Hyperliquid's setups (the default), on
 * markets picked next if any, or Polymarket's markets worth a look, in a
 * category picked next (or about any topic typed).
 */
function opportunityOptions(markets: PromptCommand[]): PromptCommand[] {
  return [
    {
      id: "perps",
      label: "perps",
      hint: "[market…] [1h|4h|1d]",
      description: "Hyperliquid: the market's mood, the best setups",
      example: "/opportunities perps BTC ETH 4h",
      icon: <ChartCandlestickIcon />,
      options: markets,
      many: true,
    },
    {
      id: "predictions",
      label: "predictions",
      hint: `${PLATFORM_HINT}[category|topic] [1-10]`,
      description: "Prediction markets: big moves, closing soon, coin flips",
      example: "/opportunities predictions crypto",
      icon: <VoteIcon />,
      options: [
        ...platformOptions("/opportunities predictions"),
        ...ODDS_CATEGORIES.map((c) => ({ ...c, example: `/opportunities predictions ${c.label}` })),
      ],
    },
  ].map((c) => ({ ...c, group: "Brief" }))
}

const CATEGORIES: Record<string, string> = {
  crypto: "Crypto",
  stocks: "Stocks",
  preipo: "Pre-IPO",
  commodities: "Commodities",
  indices: "Indices",
  fx: "FX",
}

/**
 * Every market on Hyperliquid as options for /price and /book: in
 * sections by what it is (crypto, stocks, pre-IPO…), busiest first, each
 * found by its ticker or what it's known by ("anthropic" finds xyz:ANT).
 */
export function marketCommandOptions(markets: PerpMarket[]): PromptCommand[] {
  const order = Object.values(CATEGORIES)
  const section = (m: PerpMarket) =>
    !m.category ? "Crypto" : (CATEGORIES[m.category] ?? m.category.charAt(0).toUpperCase() + m.category.slice(1))
  const rank = (m: PerpMarket) => {
    const i = order.indexOf(section(m))
    return i < 0 ? order.length : i
  }
  return [...markets]
    .sort((a, b) => rank(a) - rank(b) || (b.dayVolumeUsd ?? 0) - (a.dayVolumeUsd ?? 0))
    .map((m) => {
      const price = m.midPx ?? m.markPx
      const change = m.prevDayPx ? ((m.markPx - m.prevDayPx) / m.prevDayPx) * 100 : undefined
      const changeText = change === undefined ? "" : ` · ${change > 0 ? "+" : ""}${change.toFixed(2)}%`
      return {
        id: m.name,
        label: m.name,
        hint: m.keywords?.slice(0, 3).join(" · "),
        description: `$${price.toLocaleString("en-US", { maximumSignificantDigits: 6 })}${changeText}`,
        keywords: m.keywords,
        icon: <ChartCandlestickIcon />,
        group: section(m),
      }
    })
}

/**
 * The menu's shortcuts, in sections: the wallet's, trading's, then the
 * agent's own. `markets`: every market (marketCommandOptions), once
 * loaded, for /price and /book; a few well-known ones until then.
 */
export function slashCommands(actions: SlashActions, markets?: PromptCommand[]): PromptCommand[] {
  return [
    {
      id: "deposit",
      label: "deposit",
      hint: "[network] [token]",
      description: "Show your wallet's address to add funds",
      example: "/deposit base USDC",
      icon: <QrCodeIcon />,
      options: networkOptions,
      group: WALLET,
    },
    {
      id: "withdraw",
      label: "withdraw",
      hint: "<amount> [network]",
      description: "Move USDC from Hyperliquid back to your wallet",
      example: "/withdraw 50 base",
      icon: <ArrowDownToLineIcon />,
      group: WALLET,
    },
    {
      id: "balance",
      label: "balance",
      hint: "[network]",
      description: "What's in your wallet",
      example: "/balance solana",
      icon: <WalletIcon />,
      options: networkOptions,
      group: WALLET,
    },
    {
      id: "send",
      label: "send",
      hint: "<amount> <token> to <address> [network]",
      description: "Send tokens, after you approve",
      example: "/send 5 USDC to 0x1f…a9c2 base",
      icon: <SendIcon />,
      group: WALLET,
    },
    {
      id: "swap",
      label: "swap",
      hint: "<amount> <token> to <token> [network]",
      description: "Swap at the best price found",
      example: "/swap 20 USDC to WETH base",
      icon: <ArrowLeftRightIcon />,
      group: WALLET,
    },
    {
      id: "price",
      label: "price",
      hint: "<market> [market…]",
      description: "Perp prices on Hyperliquid, as a card",
      example: "/price BTC ETH SOL",
      icon: <ChartNoAxesColumnIcon />,
      options: markets?.length ? markets : marketOptions,
      group: TRADING,
    },
    {
      id: "chart",
      label: "chart",
      hint: "<market> [5m|15m|1h|4h|1d]",
      description: "A market's price chart, with its trend and levels",
      example: "/chart BTC 4h",
      icon: <ChartLineIcon />,
      options: markets?.length ? markets : marketOptions,
      group: TRADING,
    },
    {
      id: "opportunities",
      label: "opportunities",
      hint: "[perps|predictions] [market…|topic]",
      description: "A morning brief: the market's mood, the best setups, what to watch",
      example: "/opportunities",
      icon: <SunriseIcon />,
      options: opportunityOptions(markets?.length ? markets : marketOptions),
      group: TRADING,
    },
    {
      id: "ideas",
      label: "ideas",
      hint: "[market…] [1h|4h|1d]",
      description: "Trade ideas from the candles, to start on paper or live",
      example: "/ideas BTC ETH 4h",
      icon: <LightbulbIcon />,
      options: markets?.length ? markets : marketOptions,
      group: TRADING,
    },
    {
      id: "book",
      label: "book",
      hint: "<market>",
      description: "A market's order book on Hyperliquid",
      example: "/book BTC",
      icon: <BookTextIcon />,
      options: markets?.length ? markets : marketOptions,
      group: TRADING,
    },
    {
      id: "funding",
      label: "funding",
      hint: "[xyz]",
      description: "Perps with the highest funding now",
      example: "/funding",
      icon: <PercentIcon />,
      group: TRADING,
    },
    {
      id: "long",
      label: "long",
      hint: "<market> <size in USD> [leverage]x [sl <price>] [tp <price>]",
      description: "Open a long on Hyperliquid, within your rules",
      example: "/long BTC 500 5x sl 95000 tp 110000",
      icon: <TrendingUpIcon />,
      group: TRADING,
    },
    {
      id: "short",
      label: "short",
      hint: "<market> <size in USD> [leverage]x [sl <price>] [tp <price>]",
      description: "Open a short on Hyperliquid, within your rules",
      example: "/short xyz:GOLD 300 3x sl 2800",
      icon: <TrendingDownIcon />,
      group: TRADING,
    },
    {
      id: "when",
      label: "when",
      hint: "<market> above|below <price> long|short <size in USD> [leverage]x [sl <price>] [trail <%>] [tp <price>] [paper]",
      description: "A strategy: open a position when the price gets there",
      example: "/when BTC above 100000 long 500 5x trail 2% tp 120000",
      icon: <ZapIcon />,
      group: TRADING,
    },
    {
      id: "limit",
      label: "limit",
      hint: "<amount> <token> to <token> at <price> [network]",
      description: "A limit order that fills at your price or better",
      example: "/limit 100 USDC to WETH at 2500 base",
      icon: <ChartCandlestickIcon />,
      group: TRADING,
    },
    {
      id: "positions",
      label: "positions",
      description: "Show your open positions and P&L",
      icon: <ActivityIcon />,
      run: actions.showPositions,
      group: TRADING,
    },
    {
      id: "strategies",
      label: "strategies",
      description: "Show this agent's strategies",
      icon: <ZapIcon />,
      run: actions.showStrategies,
      group: TRADING,
    },
    {
      id: "orders",
      label: "orders",
      description: "Show this agent's current orders",
      icon: <ReceiptTextIcon />,
      run: actions.showOrders,
      group: TRADING,
    },
    {
      // The same command as Trading's, listed here too: "/opportunities predictions".
      id: "opportunities-predictions",
      label: "opportunities",
      hint: `predictions ${PLATFORM_HINT}[category|topic] [1-10]`,
      description: "Prediction markets worth a look today, and why",
      example: "/opportunities predictions sports",
      icon: <SunriseIcon />,
      options: opportunityOptions(markets?.length ? markets : marketOptions),
      group: PREDICTIONS,
    },
    {
      id: "trending",
      label: "trending",
      hint: "[perps|predictions] [1-10]",
      description: "What's moving in trading and prediction markets today",
      example: "/trending",
      icon: <FlameIcon />,
      options: TRENDING,
      group: PREDICTIONS,
    },
    {
      id: "odds",
      label: "odds",
      hint: `${PLATFORM_HINT}[category] [1-10] or [topic]`,
      description: "Prediction markets' odds, to bet on from the card",
      example: "/odds sports 5",
      icon: <VoteIcon />,
      options: [...platformOptions("/odds"), ...ODDS_CATEGORIES],
      group: PREDICTIONS,
    },
    // Comparing needs two platforms.
    ...(PLATFORMS.length > 1
      ? [
          {
            id: "compare",
            label: "compare",
            hint: "<topic or category>",
            description: "The same markets on every platform, side by side, and the best price",
            example: "/compare bitcoin",
            icon: <ArrowLeftRightIcon />,
            options: ODDS_CATEGORIES.map((c) => ({ ...c, hint: undefined, example: `/compare ${c.label}` })),
            group: PREDICTIONS,
          },
        ]
      : []),
    {
      id: "bets",
      label: "bets",
      description: "Show this agent's bets, paper and live",
      icon: <TicketIcon />,
      run: actions.showBets,
      group: PREDICTIONS,
    },
    {
      id: "schedule",
      label: "schedule",
      hint: "<what> <when>",
      description: "Put a job on a schedule",
      example: "/schedule check my balances every Monday at 9am",
      icon: <CalendarClockIcon />,
      group: AGENT,
    },
    {
      id: "automate",
      label: "automate",
      hint: "[what]",
      description: "Turn a trade, bet or idea into a playbook your agent runs",
      example: "/automate this trade",
      icon: <RepeatIcon />,
      options: AUTOMATE_PLAYBOOKS,
      group: AGENT,
    },
    {
      id: "playbooks",
      label: "playbooks",
      description: "Show this agent's playbooks",
      icon: <BookOpenIcon />,
      run: actions.showPlaybooks,
      group: AGENT,
    },
    {
      id: "memory",
      label: "memory",
      description: "Show what this agent remembers",
      icon: <BrainIcon />,
      run: actions.showMemory,
      group: AGENT,
    },
    {
      id: "history",
      label: "history",
      description: "Show your previous chats with this agent",
      icon: <HistoryIcon />,
      run: actions.showHistory,
      group: AGENT,
    },
    {
      id: "new",
      label: "new",
      description: "Start a new chat",
      icon: <SquarePenIcon />,
      run: actions.newChat,
      group: AGENT,
    },
  ]
}

const NAMES = slashCommands({ newChat() {}, showOrders() {}, showPositions() {}, showStrategies() {}, showBets() {}, showPlaybooks() {}, showMemory() {}, showHistory() {} }).map((c) => c.label)

/** How long the "/command" a sent message starts with is ("/balance" of "/balance base"); 0 if none. */
export function slashPrefixLength(text: string): number {
  const typed = /^\/(\S+)(?=\s|$)/.exec(text)?.[1].toLowerCase()
  return typed && NAMES.includes(typed) ? typed.length + 1 : 0
}
