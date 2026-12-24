import Image from "next/image"
import { LIMITLESS_ON } from "@/lib/prediction-platforms"
import type { IconType } from "react-icons"
import { LuCalendarClock, LuTicket, LuZap } from "react-icons/lu"
import { FaSlack } from "react-icons/fa"
import { SiGithub, SiGmail, SiGooglecalendar, SiLinear, SiTelegram } from "react-icons/si"

import type { Connection, ConnectionProvider } from "@/lib/api/types"
import { cn } from "@/lib/utils"

/**
 * The apps agents can use, keyed like Agent.tools ("google_calendar"…):
 * only the ones that work, each through the user's own account (LIVE_APPS).
 * A new app is added here once the backend has it.
 */

export type AppCategory = "email" | "social" | "development" | "wallets" | "bridges" | "finance" | "trading" | "automation"

/** dApps: on top, as a category of its own, beside each app's own one. */
export const DAPPS = { id: "dapps", label: "dApps" } as const

/** dApps first, the rest as they were. */
export const dappsFirst = <T extends { dapp?: boolean }>(apps: T[]) =>
  [...apps].sort((a, b) => Number(!!b.dapp) - Number(!!a.dapp))

export const CATEGORIES: { id: AppCategory; label: string }[] = [
  { id: "email", label: "Email and calendar" },
  { id: "social", label: "Social" },
  { id: "development", label: "Development" },
  { id: "wallets", label: "Agent wallets" },
  { id: "bridges", label: "Bridges" },
  { id: "finance", label: "Finance" },
  { id: "trading", label: "Trading" },
  { id: "automation", label: "Automation" },
]

export interface AppInfo {
  /** The tool key agents list in Agent.tools. */
  key: string
  name: string
  description: string
  category: AppCategory
  /** What agents can do with it (only for apps that work). */
  capabilities?: string[]
  /** What waits for the user's approval. */
  safeguard?: string
  /** A decentralised app, on-chain (Uniswap, Aave…): listed under dApps, and first wherever it's listed. */
  dapp?: boolean
  /** Other categories it's listed under too (Relay: trading, and bridges). */
  alsoIn?: AppCategory[]
  /** Set up on its own page, not by signing in to an account (Telegram: your own bot). */
  setup?: boolean
  /**
   * Comes with another app's account (Privy Bridge with the Privy wallet,
   * Uniswap with Altana): set up there, nothing of its own to connect.
   */
  runsOn?: string
  /** Comes with either of these wallets (Relay: Altana's or Privy's), whichever the user has. */
  wallets?: string[]
  /** Part of makbots: nothing to connect, always there (Schedules). */
  builtIn?: boolean
  /** Why connect it, finishing "Connect your Google account…", e.g. "so agents can use your calendar". */
  connectReason?: string
  /**
   * What a person can let an agent do with their account, each on its own
   * (apps that connect to the user's account). Same keys as the backend's
   * integration definition.
   */
  permissions?: AppPermission[]
}

export interface AppPermission {
  key: string
  label: string
  description: string
  /** Permissions it can't work without: switched on with it (and it goes off without them). */
  requires?: string[]
  /**
   * Spends from the Altana wallet with the agent's own key: turning it on
   * grants the key first with the passkey, if the agent has none.
   */
  walletKey?: boolean
}

const ALL_APPS: AppInfo[] = [
  {
    key: "google_calendar",
    name: "Google Calendar",
    description: "See what's on and find free time. Adding, moving or cancelling events waits for your OK.",
    category: "email",
    capabilities: ["See your events and when you're busy", "Add, move and delete events on your main calendar"],
    safeguard: "Every new, moved or deleted event asks you first. Guests are only emailed once you approve.",
    connectReason: "so agents can use your calendar",
    permissions: [
      { key: "view", label: "See events", description: "What's on, and when you're free" },
      { key: "create", label: "Add events", description: "New events and invites, after you approve" },
      { key: "update", label: "Change events", description: "Move, rename or edit them, after you approve", requires: ["view"] },
      { key: "delete", label: "Delete events", description: "Remove events, after you approve", requires: ["view"] },
    ],
  },
  {
    key: "gmail",
    name: "Gmail",
    description: "Agents write emails and send them from your Gmail, once you've read and approved each one.",
    category: "email",
    capabilities: ["Write and send emails from your Gmail, as you"],
    safeguard: "Every email asks you first, shown exactly as it will be sent. Agents can't read your inbox.",
    connectReason: "so agents can send email as you",
    permissions: [{ key: "send", label: "Send email", description: "From your Gmail, each one after you approve" }],
  },
  {
    key: "github",
    name: "GitHub",
    description: "Agents read your code, issues, pull requests and Actions runs, on the repositories you choose.",
    category: "development",
    capabilities: [
      "Read code, folders and commits",
      "See issues and pull requests, with their comments and changes",
      "See how builds and deploys went in GitHub Actions",
    ],
    safeguard: "Read only: agents can't push, comment, merge or change anything. Only the repositories you choose.",
    connectReason: "so agents can read your repositories",
    permissions: [
      { key: "code", label: "See repositories and code", description: "Files, folders, search and commits" },
      { key: "issues", label: "See issues and pull requests", description: "With their comments, reviews and changes", requires: ["code"] },
      { key: "actions", label: "See Actions runs", description: "Builds, tests and deploys, and how they went", requires: ["code"] },
    ],
  },
  {
    key: "linear",
    name: "Linear",
    description: "Agents find, file and update issues in your Linear, and keep an eye on projects and cycles.",
    category: "development",
    capabilities: [
      "Search and read issues, with their comments",
      "See projects and cycles, and how far along each is",
      "Create issues, change status, assignee and priority, and comment, as you",
    ],
    safeguard: "Seeing and changing are allowed separately, per agent. Every change shows in Linear's history, where you can undo it.",
    connectReason: "so agents can work with your issues",
    permissions: [
      { key: "read", label: "See issues, projects and cycles", description: "Search issues, read them with their comments" },
      { key: "write", label: "Create and update issues, and comment", description: "As you, straight away", requires: ["read"] },
    ],
  },
  {
    key: "wallet",
    name: "Privy wallet",
    description:
      "A wallet in your own Privy app that your agents share and pay from, on Ethereum, Base, Arbitrum, Optimism, Polygon and Solana, with addresses on Sui and Tron to receive.",
    category: "wallets",
    capabilities: [
      "See the wallet's address and what it holds on each network",
      "Send ETH, POL or USDC to an address, on the network you choose",
    ],
    safeguard:
      "The wallet lives in your own Privy app, not with makbots. Every payment waits for your approval, and changing your app secret in Privy cuts makbots off at once.",
    connectReason: "so agents can hold and send money",
    permissions: [
      { key: "view", label: "See the wallet", description: "Its address and balances" },
      { key: "send", label: "Send payments", description: "Each one after you approve", requires: ["view"] },
    ],
  },
  {
    key: "privy_bridge",
    name: "Privy Bridge",
    description:
      "Move money between chains, EVM and Solana either way, from your Privy wallet. Powered by Privy and comes with the Privy wallet: nothing else to set up.",
    category: "bridges",
    runsOn: "wallet",
    capabilities: [
      "Move USDC between Ethereum, Base, Arbitrum, Polygon and Solana, in either direction",
      "Move ETH between Ethereum, Base and Arbitrum",
      "See what would arrive and the fees before anything moves",
      "Lands in your own Privy wallet on the other chain, or an address you give",
    ],
    safeguard:
      "Bridges go through Privy's transfer feature in your own Privy app. Every one waits for your approval, with the quote on the card.",
    connectReason: "so agents can move money between chains",
    permissions: [
      { key: "quote", label: "See bridge quotes", description: "What would arrive, and the fees" },
      { key: "bridge", label: "Bridge funds", description: "Each one after you approve", requires: ["quote"] },
    ],
  },
  {
    key: "altana",
    name: "Altana (Wallet Service)",
    description:
      "A wallet your agents share and pay from, within limits you set.",
    category: "wallets",
    capabilities: [
      "See the wallet's address and what it holds on each network you turn on",
      "Send USDC, USDT or your own tokens to an address, within its spending limit",
      "Choose which networks and tokens agents may use, and add any token by its contract address",
    ],
    safeguard:
      "Your passkey holds the wallet. Each agent gets its own key, limited on-chain to the tokens you allow, and you can revoke it any time.",
    connectReason: "so agents can hold and send money",
    permissions: [
      { key: "view", label: "See the wallet", description: "Its address and balances" },
      { key: "send", label: "Send payments", description: "On its own, within its spending limit", requires: ["view"], walletKey: true },
    ],
  },
  {
    key: "uniswap",
    wallets: ["altana", "wallet"],
    dapp: true,
    name: "Uniswap",
    description:
      "Agents swap tokens from your wallet: Ethereum, Base, Arbitrum, Optimism and Polygon. Comes with your Privy wallet: nothing else to set up.",
    category: "trading",
    capabilities: [
      "Check swap prices",
      "Swap tokens for others, from whichever wallet is on the network",
    ],
    safeguard:
      "Every swap waits for your approval, with the quote on the card, and never gets less than the minimum you approved. What it buys stays in your wallet.",
    connectReason: "so agents can swap tokens",
    permissions: [
      { key: "quote", label: "Get prices", description: "What a swap would get now" },
      { key: "trade", label: "Swap tokens", description: "Each one after you approve", requires: ["quote"], walletKey: true },
    ],
  },
  {
    key: "aave",
    wallets: ["altana", "wallet"],
    dapp: true,
    name: "Aave",
    description:
      "Agents lend tokens from your wallet to earn interest, and borrow against them: Ethereum, Base, Arbitrum, Optimism and Polygon. Comes with your Privy wallet: nothing else to set up.",
    category: "finance",
    capabilities: [
      "See lending rates, and what the wallet has supplied",
      "Supply tokens and withdraw them, from whichever wallet is on the network",
      "Borrow against what the wallet supplied, and repay",
    ],
    safeguard:
      "Every supply, withdrawal, loan and repayment waits for your approval. What it supplies stays your wallet's, and comes back to it. A loan is never taken or left close to liquidation (a health factor under 1.5).",
    connectReason: "so agents can lend tokens",
    permissions: [
      { key: "view", label: "See rates", description: "What lending earns, and what's supplied" },
      { key: "lend", label: "Supply and withdraw", description: "Each one after you approve", requires: ["view"], walletKey: true },
      { key: "borrow", label: "Borrow and repay", description: "Against what it supplied, each one after you approve", requires: ["view"], walletKey: true },
    ],
  },
  {
    key: "textile",
    wallets: ["altana", "wallet"],
    dapp: true,
    name: "Textile",
    description:
      "Agents swap stablecoins across currencies from your wallet, at market makers' prices: Ethereum, Base and Polygon. Comes with your Privy wallet: nothing else to set up.",
    category: "trading",
    capabilities: [
      "Check FX prices for local stablecoins like cNGN, IDRX, wBRL and wARS, against USDT or USDC",
      "Swap them for other currencies, from whichever wallet is on the network",
    ],
    safeguard:
      "Every swap waits for your approval. The price is fixed when it runs, never under the minimum you approved. What it buys stays in your wallet.",
    connectReason: "so agents can swap currencies",
    permissions: [
      { key: "quote", label: "Get prices", description: "What a currency swap would get now" },
      { key: "trade", label: "Swap currencies", description: "Each one after you approve", requires: ["quote"], walletKey: true },
    ],
  },
  {
    key: "relay",
    wallets: ["altana", "wallet"],
    dapp: true,
    name: "Relay",
    description:
      "Bridge and swap from your wallet through Relay: move USDC and USDT to other chains in seconds, Solana and Tron included, and swap tokens at the best route across exchanges. Comes with your Privy wallet: nothing else to set up.",
    category: "trading",
    alsoIn: ["bridges"],
    capabilities: [
      "Move USDC or USDT from Ethereum, Base, Arbitrum, Optimism or Polygon",
      "To Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, Celo, Solana or Tron, in your own wallet there or an address you give",
      "Swap tokens on any of those networks, such as USDT for USDC on Base, or USDC for ETH to pay network fees",
      "See what you'd get, the least, and the fees before anything moves",
    ],
    safeguard:
      "Every bridge and swap waits for your approval, with the quote on the card. makbots checks Relay's transaction before it's sent and runs each swap without sending it first: the wallet must give exactly what you approved, get at least the minimum, and lose nothing else.",
    connectReason: "so agents can bridge and swap",
    permissions: [
      { key: "quote", label: "See prices", description: "What a bridge or swap would get, and the fees" },
      { key: "bridge", label: "Bridge funds", description: "Each one after you approve", requires: ["quote"] },
      { key: "trade", label: "Swap tokens", description: "Each one after you approve", requires: ["quote"] },
    ],
  },
  {
    key: "jupiter",
    runsOn: "wallet",
    dapp: true,
    name: "Jupiter",
    description:
      "Swap tokens on Solana at the best price across its exchanges, from your Privy wallet. Comes with the Privy wallet: nothing else to set up.",
    category: "trading",
    capabilities: [
      "Swap SOL, USDC and other Solana tokens, such as SOL for USDC or USDC for JUP",
      "Find tokens by name and see whether Jupiter has verified them",
      "See what you'd get, the least, the price impact and the fees before anything moves",
    ],
    safeguard:
      "Every swap waits for your approval, with the quote on the card. It's made at Jupiter's price then, never under the minimum you approved, and what it buys stays in your wallet. Tokens Jupiter hasn't verified are named on the card, and ones it flags as suspicious are never swapped.",
    connectReason: "so agents can swap tokens on Solana",
    permissions: [
      { key: "quote", label: "Get prices", description: "Find tokens, and what a swap would get" },
      { key: "trade", label: "Swap tokens", description: "Each one after you approve", requires: ["quote"] },
    ],
  },
  {
    key: "zerox",
    wallets: ["wallet", "altana"],
    dapp: true,
    name: "0x",
    description:
      "Swap tokens on Ethereum and Base at the best price across their exchanges (Uniswap, Aerodrome, Curve and more), from your Privy wallet. Comes with your wallet: nothing else to set up.",
    category: "trading",
    capabilities: [
      "Swap tokens on Ethereum and Base from your Privy wallet",
      "Any token by its contract address, including newer ones on Base",
      "See what you'd get, the least, 0x's fee, the network fee and any token tax before anything moves",
    ],
    safeguard:
      "Every swap waits for your approval, with the quote on the card. makbots checks 0x's transaction before it's sent, approves exactly the amount sold, and runs each swap without sending it first: the wallet must give exactly what you approved, get at least the minimum, and lose nothing else.",
    connectReason: "so agents can swap tokens",
    permissions: [
      { key: "quote", label: "Get prices", description: "What a swap would get, and the fees" },
      { key: "trade", label: "Swap tokens", description: "Each one after you approve", requires: ["quote"] },
    ],
  },
  {
    key: "cow",
    runsOn: "wallet",
    dapp: true,
    name: "CoW Protocol",
    description:
      "Market and limit orders from your Privy wallet on Ethereum, Base, Arbitrum and Polygon: sell a token when it reaches your price, protected from front-running, with no gas to place or cancel an order. Comes with the Privy wallet: nothing else to set up.",
    category: "trading",
    capabilities: [
      "Limit orders that wait for your price, such as selling WETH at 4,000 USDC, open for up to 90 days",
      "Market orders that fill within minutes at the price now or better",
      "See your orders, what has filled, and cancel open ones",
    ],
    safeguard:
      "Every order waits for your approval, with the least you get and when it expires on the card. It sells exactly what you approved, for at least the price you approved, into your own wallet. CoW may take only what your open orders need, and cancelling costs nothing.",
    connectReason: "so agents can place orders",
    permissions: [
      { key: "quote", label: "See prices and orders", description: "What an order would get, and your orders" },
      { key: "trade", label: "Place and cancel orders", description: "Each order after you approve", requires: ["quote"] },
    ],
  },
  {
    key: "hyperliquid",
    runsOn: "wallet",
    dapp: true,
    name: "Hyperliquid",
    description:
      "Trade perpetuals from your Privy wallet's Hyperliquid account: go long or short with leverage on crypto, and on gold, silver, stocks and FX, with take profit and stop loss. Your agents trade only within the rules you set for each of them.",
    category: "trading",
    capabilities: [
      "Long or short BTC, ETH, SOL and more, or gold, silver, oil, stocks and FX on builder markets (xyz:GOLD)",
      "Market or limit entries with take profit and stop loss, closed in part or in full",
      "Your rules for each agent: markets, sides, leverage, position sizes, open positions, daily loss and stop losses",
      "Deposit USDC from your wallet on Base, Ethereum, Arbitrum, Optimism or Polygon, and withdraw it back to any of them",
    ],
    safeguard:
      "Every new position must fit the rules you set for that agent, checked in code when it's asked and again when it opens; an agent with no rules can't open any. On autopilot (the default) it trades within them on its own, including strategies that open a position when the price reaches a level; set it to ask first and you approve each one. Closing, take profit, stop loss and cancelling happen at once, since they only lower risk. makbots trades with a key of its own that your wallet approves, which can't withdraw: withdrawals go only to your wallet, after you approve.",
    connectReason: "so agents can trade perps",
    permissions: [
      { key: "read", label: "See markets and positions", description: "Prices, funding, your account and positions" },
      {
        key: "trade",
        label: "Trade within your rules",
        description: "Positions and strategies within your rules (on autopilot, or after you approve); closing and TP/SL at once",
        requires: ["read"],
      },
      { key: "funds", label: "Deposit and withdraw", description: "Each one after you approve", requires: ["read"] },
    ],
  },
  {
    key: "polymarket",
    runsOn: "wallet",
    dapp: true,
    name: "Polymarket",
    description:
      "Prediction markets on elections, central banks, sports, crypto and more: see what the market expects and how its odds moved, practise with pretend money, and place live bets from your own Polymarket account.",
    category: "trading",
    capabilities: [
      "Find markets about any topic, or the most traded today, with each outcome's odds",
      "An outcome's price history, the best bid and ask, volume and when it's decided",
      "Practice bets with pretend money, filled at the real order book and settled when the market is decided",
      "Live bets from your own Polymarket account, within the betting rules you set",
    ],
    safeguard:
      "Practice bets move no money. Live bets use your own Polymarket account, only within the betting rules you set for each agent (on autopilot, or with your approval each time), and adding funds always asks you first.",
    connectReason: "so agents can read prediction markets",
    permissions: [
      { key: "read", label: "See markets and odds", description: "Markets, their odds and history" },
      { key: "paper", label: "Practice bets", description: "Placed and sold when you ask; no money moves", requires: ["read"] },
      {
        key: "trade",
        label: "Live bets",
        description: "Real bets within your rules (on autopilot, or with your approval each time), and selling them",
        requires: ["read"],
      },
      { key: "funds", label: "Add funds", description: "USDC from your wallet, with your approval each time", requires: ["read"] },
    ],
  },
  {
    key: "limitless",
    runsOn: "wallet",
    dapp: true,
    name: "Limitless",
    description:
      "Prediction markets on Base about crypto prices, football and other sports, politics and finance: see what the market expects and how its odds moved, practise with pretend money, and place live bets from your own Limitless account.",
    category: "trading",
    capabilities: [
      "Find markets about any topic, or what's trending, with each outcome's odds",
      "An outcome's price history and the best bid and ask",
      "Practice bets with pretend money, filled at the real order book and settled when the market is decided",
      "Live bets from your own Limitless account, made in a click for your Privy wallet, within the betting rules you set",
    ],
    safeguard:
      "Practice bets move no money. Live bets come from your own Privy wallet on Base, which signs each one, only within the betting rules you set for each agent (on autopilot, or with your approval each time).",
    connectReason: "so agents can read prediction markets",
    permissions: [
      { key: "read", label: "See markets and odds", description: "Markets, their odds and history" },
      { key: "paper", label: "Practice bets", description: "Placed and sold when you ask; no money moves", requires: ["read"] },
      {
        key: "trade",
        label: "Live bets",
        description: "Real bets within your rules (on autopilot, or with your approval each time), and selling them",
        requires: ["read"],
      },
    ],
  },
  {
    key: "slack",
    name: "Slack",
    description: "Your own Slack app, made in a few minutes: agents read channels and post updates, and you message an agent right from Slack.",
    category: "social",
    capabilities: [
      "Make your own Slack app from Makbots' setup file, and paste its two keys",
      "Agents read channels and threads, and post in them or in direct messages",
      "Message your agent or @mention it in a channel: it answers there",
    ],
    safeguard: "The app and its keys stay yours: makbots holds no Slack app of its own. Every post asks you first, unless you choose Always allow, and only your own Slack account reaches your agent.",
    connectReason: "so agents can work in your Slack",
    permissions: [
      { key: "read", label: "See channels and messages", description: "Public channels, and private ones the app is added to" },
      { key: "send", label: "Post messages", description: "Each one after you approve" },
    ],
  },
  {
    key: "telegram",
    name: "Telegram",
    description: "Message one of your agents on Telegram, with your own bot, and get its answers there.",
    category: "social",
    setup: true,
    capabilities: [
      "Make your own Telegram bot with BotFather in about two minutes",
      "Pick the agent that answers it, and switch whenever you like",
      "Talk to it from your phone: its chat shows up in Makbots too",
    ],
    safeguard: "Only your own Telegram account reaches the agent. Anything that needs your approval still asks you in Makbots.",
  },
  {
    key: "schedules",
    name: "Schedules",
    description: "Agents do things on a timetable for you: once, every few hours, daily, on chosen days, or monthly.",
    category: "automation",
    builtIn: true,
    capabilities: [
      "Tell an agent what to do and when, in your time zone",
      "Pause, edit or run a schedule now, and see how each run went",
    ],
    safeguard: "Each run is a message to the agent from you: anything that needs your approval still asks you first.",
  },
  {
    key: "trading_strategies",
    name: "Trading strategies",
    description: "Trades that wait for their price: open a position when a market breaks a level or dips to one, live or on paper.",
    category: "automation",
    builtIn: true,
    capabilities: [
      "Ask an agent for a strategy in words, or with /when",
      "Stops and take profits placed with it, and trailing stops moved as the price goes",
      "Paper mode to try a strategy without money; cancel any one here",
    ],
    safeguard: "Each opens in code, checked against the agent's trading rules when it fires. On \"Ask me first\" you approve each strategy before it starts.",
  },
  {
    key: "prediction_bets",
    name: "Bets",
    description: "Every bet on prediction markets, paper and live: open ones with what they're worth now, and how the decided ones went.",
    category: "automation",
    builtIn: true,
    capabilities: [
      "Bet from an odds card in the chat (/odds), or ask an agent",
      "Sell an open bet here; decided ones settle on their own, and the agent posts the result",
    ],
    safeguard: "Practice bets move no money. Live bets need the venue's account (Polymarket) and the agent's betting rules.",
  },
]

/**
 * Altana's passkey wallet isn't stable yet: off, it's hidden from what
 * people see (Apps, setup, Spending, a dApp's wallets and networks). Only
 * the screens: its logic all stays, and wallets already made keep working,
 * cards in the chat included.
 */
export const ALTANA_ON = false

/** Whether an app is shown in the Apps list (Altana only when it's on). */
export const listed = (app: AppInfo) => ALTANA_ON || app.key !== "altana"

/** Chains only Altana's wallet gives (hidden from the dApps' networks while it's off). */
export const ALTANA_ONLY_CHAINS = new Set(["bnb", "bnb_testnet", "celo", "celo_sepolia"])

/** Every app there is (Limitless only when it's on: LIMITLESS_ON). */
export const APPS: AppInfo[] = ALL_APPS.filter((a) => LIMITLESS_ON || a.key !== "limitless")

/**
 * The apps that really connect: the account each goes through
 * (Connection.provider), and what that account must have granted (an OAuth
 * scope; one Google account serves several apps, each asked for on its own).
 * Same as the backend's integration definitions.
 */
export const LIVE_APPS: Record<string, { provider: ConnectionProvider; alsoVia?: ConnectionProvider[]; scope?: string }> = {
  google_calendar: { provider: "google", scope: "https://www.googleapis.com/auth/calendar.events" },
  gmail: { provider: "google", scope: "https://www.googleapis.com/auth/gmail.send" },
  // A GitHub App's permissions are set on the app: no scopes.
  github: { provider: "github" },
  // The makbots app in Linear: its scopes are asked for when connecting.
  linear: { provider: "linear" },
  // The user's own Slack app: they enter its keys on the app's page.
  slack: { provider: "slack" },
  // In the user's own Privy app: they enter its keys on the app's page.
  wallet: { provider: "privy" },
  // Comes with the Privy wallet: nothing of its own to connect.
  privy_bridge: { provider: "privy" },
  // Made with the user's passkey in their browser: nothing to sign in to.
  altana: { provider: "altana" },
  // Runs on the Altana wallet: nothing of its own to connect.
  uniswap: { provider: "altana", alsoVia: ["privy"] },
  aave: { provider: "altana", alsoVia: ["privy"] },
  textile: { provider: "altana", alsoVia: ["privy"] },
  // Comes with either wallet: connected through whichever the user has.
  relay: { provider: "altana", alsoVia: ["privy"] },
  // Comes with the Privy wallet (its Solana address): nothing of its own to connect.
  jupiter: { provider: "privy" },
  // Comes with either wallet: connected through whichever the user has.
  zerox: { provider: "privy", alsoVia: ["altana"] },
  // Comes with the Privy wallet: nothing of its own to connect.
  cow: { provider: "privy" },
  // Comes with the Privy wallet (its Hyperliquid account): nothing of its own to connect.
  hyperliquid: { provider: "privy" },
  // Comes with the Privy wallet (Polygon, for live bets later): nothing of its own to connect.
  polymarket: { provider: "privy" },
  // Comes with the Privy wallet (Base, for live bets later): nothing of its own to connect.
  limitless: { provider: "privy" },
}

/** What each account is called ("your Google account"). */
export const PROVIDER_NAMES: Record<ConnectionProvider, string> = {
  google: "Google",
  github: "GitHub",
  privy: "Privy",
  altana: "Altana",
  linear: "Linear",
  slack: "Slack",
}

/** The user's connection an app goes through, if it's been granted what the app needs. */
export function connectionOf(appKey: string, connections: Connection[] | undefined): Connection | undefined {
  const live = LIVE_APPS[appKey]
  return live
    ? connections?.find(
        (c) =>
          (c.provider === live.provider || live.alsoVia?.includes(c.provider)) &&
          (!live.scope || c.scopes.includes(live.scope)),
      )
    : undefined
}

/** Each app's mark: a react-icons glyph tinted in its colour, or its own logo (`src`, in public/). */
const ICONS: Record<string, { color: string } & ({ Icon: IconType; className: string } | { src: string })> = {
  google_calendar: { Icon: SiGooglecalendar, className: "text-[#4285F4]", color: "#4285F4" },
  gmail: { Icon: SiGmail, className: "text-[#EA4335]", color: "#EA4335" },
  github: { Icon: SiGithub, className: "text-g-1", color: "#24292F" },
  linear: { Icon: SiLinear, className: "text-[#5E6AD2]", color: "#5E6AD2" },
  slack: { Icon: FaSlack, className: "text-[#4A154B] dark:text-[#E01E5A]", color: "#4A154B" },
  // Multicolour: shown as is, on a dark tile where a brand colour goes.
  altana: { src: "/assets/altana.png", color: "#1E293B" },
  uniswap: { src: "/assets/uniswap.svg", color: "#F50DB4" },
  aave: { src: "/assets/aave.svg", color: "#9391F7" },
  textile: { src: "/assets/textile.svg", color: "#5272FF" },
  polymarket: { src: "/assets/polymarket.svg", color: "#1652F0" },
  limitless: { src: "/assets/limitless.svg", color: "#C3FF00" },
  telegram: { Icon: SiTelegram, className: "text-[#26A5E4]", color: "#26A5E4" },
  schedules: { Icon: LuCalendarClock, className: "text-primary", color: "#8639AC" },
  trading_strategies: { Icon: LuZap, className: "text-[#D97706]", color: "#D97706" },
  prediction_bets: { Icon: LuTicket, className: "text-[#0EA5E9]", color: "#0EA5E9" },
  wallet: { src: "/assets/privy.svg", color: "#010110" },
  privy_bridge: { src: "/assets/privy.svg", color: "#010110" },
  relay: { src: "/assets/relay.svg", color: "#4615C8" },
  jupiter: { src: "/assets/jupiter.svg", color: "#19232D" },
  zerox: { src: "/assets/zerox.svg", color: "#26272B" },
  cow: { src: "/assets/cow.svg", color: "#052B65" },
}

/**
 * The wallet a card spends from or deposits into, from its integration's
 * key (`walletApp` on the card): its short name ("Privy", "Altana") and its
 * key for AppMark. Cards made before it was sent are Altana's.
 */
export function walletBrand(walletApp?: string): { appKey: string; name: string } {
  const appKey = walletApp ?? "altana"
  const app = APPS.find((a) => a.key === appKey)
  const name = app ? app.name.replace(/\s*\(.*\)$/, "").replace(/\s+wallet$/i, "") : appKey
  return { appKey, name }
}

/** An app's brand colour (for a tile or button in it), if it has one. */
/** An app's name by its key ("limitless" → "Limitless"), else the key. */
export const appName = (appKey: string) => APPS.find((a) => a.key === appKey)?.name ?? appKey

export function appColor(appKey: string): string | undefined {
  return ICONS[appKey]?.color
}

/** An app's mark alone, in the current colour (e.g. white on its brand colour). */
export function AppMark({ appKey, className }: { appKey: string; className?: string }) {
  const icon = ICONS[appKey]
  const monogram = MONOGRAMS[appKey]
  if (!icon && monogram)
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-[22px] shrink-0 items-center justify-center rounded-[30%] text-[8px] leading-none font-semibold tracking-tight",
          monogram.className,
          className,
        )}
      >
        {monogram.text}
      </span>
    )
  if (!icon) return <span className={cn("text-[11px] font-semibold", className)}>{appKey.charAt(0).toUpperCase()}</span>
  if ("src" in icon)
    return <Image src={icon.src} alt="" aria-hidden="true" width={44} height={44} className={cn("size-[22px] object-contain", className)} />
  return <icon.Icon aria-hidden="true" className={className} />
}

/** Apps without a mark in react-icons: initials on their brand colour. */
const MONOGRAMS: Record<string, { text: string; className: string }> = {
  hyperliquid: { text: "HL", className: "bg-[#0F1A1F] text-[#97FCE4]" },
}

/** An app's mark: bare in lists, on a tile (`tile`) in cards. */
export function AppIcon({ appKey, tile = false, className }: { appKey: string; tile?: boolean; className?: string }) {
  const icon = ICONS[appKey]
  const monogram = MONOGRAMS[appKey]
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center",
        tile ? "size-12 rounded-[30%] border border-border bg-background shadow-xs" : "size-8",
        className,
      )}
    >
      {icon && "src" in icon ? (
        <Image src={icon.src} alt="" width={64} height={64} className={cn("object-contain", tile ? "size-[80%]" : "size-full")} />
      ) : icon ? (
        <icon.Icon className={cn(tile ? "size-6" : "size-[22px]", icon.className)} />
      ) : (
        <span
          className={cn(
            "flex size-[26px] items-center justify-center rounded-[30%] text-[11px] leading-none font-semibold tracking-tight",
            monogram?.className ?? "bg-secondary text-g-1",
          )}
        >
          {monogram?.text ?? appKey.charAt(0).toUpperCase()}
        </span>
      )}
    </span>
  )
}
