import Image from "next/image"
import type { IconType } from "react-icons"
import { LuCalendarClock } from "react-icons/lu"
import { SiGithub, SiGmail, SiGooglecalendar, SiTelegram } from "react-icons/si"

import type { Connection, ConnectionProvider } from "@/lib/api/types"
import { cn } from "@/lib/utils"

/**
 * The apps agents can use, keyed like Agent.tools ("google_calendar"…):
 * only the ones that work, each through the user's own account (LIVE_APPS).
 * A new app is added here once the backend has it.
 */

export type AppCategory = "email" | "social" | "development" | "finance" | "trading" | "automation"

/** dApps: on top, as a category of its own, beside each app's own one. */
export const DAPPS = { id: "dapps", label: "dApps" } as const

/** dApps first, the rest as they were. */
export const dappsFirst = <T extends { dapp?: boolean }>(apps: T[]) =>
  [...apps].sort((a, b) => Number(!!b.dapp) - Number(!!a.dapp))

export const CATEGORIES: { id: AppCategory; label: string }[] = [
  { id: "email", label: "Email and calendar" },
  { id: "social", label: "Social" },
  { id: "development", label: "Development" },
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
  /** Set up on its own page, not by signing in to an account (Telegram: your own bot). */
  setup?: boolean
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

export const APPS: AppInfo[] = [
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
    key: "altana",
    name: "Altana (Wallet Service)",
    description:
      "A wallet your agents share and pay from, within limits you set.",
    category: "finance",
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
    dapp: true,
    name: "Uniswap",
    description: "Agents swap tokens from your Altana wallet, within its limits.",
    category: "trading",
    capabilities: [
      "Check swap prices",
      "Swap the tokens it may send for others",
    ],
    safeguard:
      "Swaps go through the wallet's key: only the tokens it may send, within its spending limit. What it buys stays in your wallet.",
    connectReason: "so agents can swap tokens",
    permissions: [
      { key: "quote", label: "Get prices", description: "What a swap would get now" },
      { key: "trade", label: "Swap tokens", description: "On its own, within its spending limit", requires: ["quote"], walletKey: true },
    ],
  },
  {
    key: "aave",
    dapp: true,
    name: "Aave",
    description: "Agents lend tokens from your Altana wallet to earn interest, and borrow against them.",
    category: "finance",
    capabilities: [
      "See lending rates, and what the wallet has supplied",
      "Supply the tokens it may send, and withdraw them",
      "Borrow against what the wallet supplied, and repay",
    ],
    safeguard:
      "Lending goes through the wallet's key: only the tokens it may send, within its spending limit. What it supplies stays your wallet's, and comes back to it. A loan is never taken or left close to liquidation (a health factor under 1.5).",
    connectReason: "so agents can lend tokens",
    permissions: [
      { key: "view", label: "See rates", description: "What lending earns, and what's supplied" },
      { key: "lend", label: "Supply and withdraw", description: "On its own, within its spending limit", requires: ["view"], walletKey: true },
      { key: "borrow", label: "Borrow and repay", description: "Against what it supplied, within its spending limit", requires: ["view"], walletKey: true },
    ],
  },
  {
    key: "textile",
    dapp: true,
    name: "Textile",
    description: "Agents swap stablecoins across currencies from your Altana wallet, at market makers' prices.",
    category: "trading",
    capabilities: [
      "Check FX prices for local stablecoins like cNGN, IDRX, wBRL and wARS, against USDT or USDC",
      "Swap the tokens it may send for other currencies",
    ],
    safeguard:
      "Swaps go through the wallet's key: only the tokens it may send, within its spending limit. The price is fixed when it runs, never under the minimum you approved. What it buys stays in your wallet.",
    connectReason: "so agents can swap currencies",
    permissions: [
      { key: "quote", label: "Get prices", description: "What a currency swap would get now" },
      { key: "trade", label: "Swap currencies", description: "On its own, within its spending limit", requires: ["quote"], walletKey: true },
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
]

/**
 * The apps that really connect: the account each goes through
 * (Connection.provider), and what that account must have granted (an OAuth
 * scope; one Google account serves several apps, each asked for on its own).
 * Same as the backend's integration definitions.
 */
export const LIVE_APPS: Record<string, { provider: ConnectionProvider; scope?: string }> = {
  google_calendar: { provider: "google", scope: "https://www.googleapis.com/auth/calendar.events" },
  gmail: { provider: "google", scope: "https://www.googleapis.com/auth/gmail.send" },
  // A GitHub App's permissions are set on the app: no scopes.
  github: { provider: "github" },
  // The Privy wallet ("wallet", provider "privy") is paused: Altana is the wallet for now.
  // Made with the user's passkey in their browser: nothing to sign in to.
  altana: { provider: "altana" },
  // Runs on the Altana wallet: nothing of its own to connect.
  uniswap: { provider: "altana" },
  aave: { provider: "altana" },
  textile: { provider: "altana" },
}

/** What each account is called ("your Google account"). */
export const PROVIDER_NAMES: Record<ConnectionProvider, string> = { google: "Google", github: "GitHub", privy: "wallet", altana: "Altana" }

/** The user's connection an app goes through, if it's been granted what the app needs. */
export function connectionOf(appKey: string, connections: Connection[] | undefined): Connection | undefined {
  const live = LIVE_APPS[appKey]
  return live
    ? connections?.find((c) => c.provider === live.provider && (!live.scope || c.scopes.includes(live.scope)))
    : undefined
}

/** Each app's mark: a react-icons glyph tinted in its colour, or its own logo (`src`, in public/). */
const ICONS: Record<string, { color: string } & ({ Icon: IconType; className: string } | { src: string })> = {
  google_calendar: { Icon: SiGooglecalendar, className: "text-[#4285F4]", color: "#4285F4" },
  gmail: { Icon: SiGmail, className: "text-[#EA4335]", color: "#EA4335" },
  github: { Icon: SiGithub, className: "text-g-1", color: "#24292F" },
  // Multicolour: shown as is, on a dark tile where a brand colour goes.
  altana: { src: "/assets/altana.png", color: "#1E293B" },
  uniswap: { src: "/assets/uniswap.svg", color: "#F50DB4" },
  aave: { src: "/assets/aave.svg", color: "#9391F7" },
  textile: { src: "/assets/textile.svg", color: "#5272FF" },
  telegram: { Icon: SiTelegram, className: "text-[#26A5E4]", color: "#26A5E4" },
  schedules: { Icon: LuCalendarClock, className: "text-primary", color: "#8639AC" },
}

/** An app's brand colour (for a tile or button in it), if it has one. */
export function appColor(appKey: string): string | undefined {
  return ICONS[appKey]?.color
}

/** An app's mark alone, in the current colour (e.g. white on its brand colour). */
export function AppMark({ appKey, className }: { appKey: string; className?: string }) {
  const icon = ICONS[appKey]
  if (!icon) return <span className={cn("text-[11px] font-semibold", className)}>{appKey.charAt(0).toUpperCase()}</span>
  if ("src" in icon)
    return <Image src={icon.src} alt="" aria-hidden="true" width={44} height={44} className={cn("size-[22px] object-contain", className)} />
  return <icon.Icon aria-hidden="true" className={className} />
}

/** Apps without a mark in react-icons: initials on their brand colour. */
const MONOGRAMS: Record<string, { text: string; className: string }> = {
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
