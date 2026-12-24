"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  ChartCandlestickIcon,
  CheckIcon,
  ChevronRightIcon,
  HistoryIcon,
  InfoIcon,
  SlidersHorizontalIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { WalletDeposit } from "@/components/agents/wallet-deposit"
import { useWorkspace } from "@/components/agents/use-workspace"
import { Choice, money, price, SideBadge, signed } from "@/components/apps/perps"
import { SessionReceipt } from "@/components/team/session-receipt"
import { DownloadReceipt } from "@/components/team/download-receipt"
import { useTeamChat } from "@/components/team/use-team-chat"
import { riskGuards, riskName, riskPreset } from "@/components/team/risk-level"
import { SaveStrategyButton, strategyLine, useTradingStrategies } from "@/components/team/trading-strategies"
import { span, useNow, useTradingSession, WorkingDot } from "@/components/team/use-trading-session"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useSidebar } from "@/components/ui/sidebar"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Slider } from "@/components/ui/slider"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { LIVE_TRADING_OFF, LIVE_TRADING_WHY } from "@/lib/early-access"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { dropDraft, hireHref, keepDraft, keptDraft } from "@/lib/hire-return"
import type {
  SessionFunding,
  PerpMarket,
  SessionProposal,
  SessionRole,
  SessionTrade,
  TradingSession,
  TradingSessionSummary,
  TradingStrategy,
} from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useSessionStore } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"


const ROLE_NAMES: Record<SessionRole, string> = { scout: "Scout", analyst: "Analyst", risk: "Risk manager", trader: "Trader" }

/** The role each of the team's own agents starts with in the form, by name (the user can change any). */
const DEFAULT_ROLES: Record<string, SessionRole> = { mak: "trader", koko: "analyst", boki: "risk", tiko: "scout" }

/** A session form left to hire an agent, kept for the way back (hire-return.ts). */
interface KeptForm {
  draft: Draft
  /** The running session it was changing, if it was. */
  editing?: string
}

/** The seat an agent's job points to ("Market scout", "Risk manager"…), for agents hired for one. */
function roleFromJob(job: string | undefined): SessionRole | undefined {
  const text = job?.toLowerCase() ?? ""
  if (text.includes("scout")) return "scout"
  if (text.includes("analyst")) return "analyst"
  if (text.includes("risk")) return "risk"
  if (text.includes("trader")) return "trader"
  return undefined
}

/** The most markets a session trades at once (session-book.ts MAX_SESSION_MARKETS). */
const MAX_MARKETS = 12

/** What each role is there to do, as the form fills it in (the same words the backend falls back on: session-book.ts ROLE_BRIEFS). */
const ROLE_BRIEFS: Record<SessionRole, string> = {
  scout:
    "Find where to trade. Scan all of Hyperliquid for the markets that are busy, moving or crowded right now, add the best few to the session for the analyst, and drop the ones that have gone quiet. Say why.",
  analyst:
    "Find the trades. Read the markets, then bring the trader a setup with entry, stop, target and why, or set a watch on a level that is not there yet. Say so when nothing is worth it.",
  risk: "Protect the budget. Review every trade the trader proposes: approve it, make it smaller or tighten its stop, or reject it with a reason. Watch the open positions and cut what is going wrong.",
  trader:
    "Decide and execute. Weigh the analyst's setups, propose the trades worth taking to the risk manager, and manage what is open: move stops, take profit, close. Say why in a sentence.",
}

const ENDED: Record<NonNullable<TradingSession["endReason"]>, string> = {
  time: "Time was up",
  drawdown: "It hit its loss limit",
  stopped: "You stopped it",
  failed: "It ran into a problem",
  unfunded: "It never got its USDC",
}

const CLOSED_BY: Record<string, string> = {
  agent: "Closed by the team",
  stop_loss: "Stop loss",
  trailing_stop: "Trailing stop",
  take_profit: "Take profit",
  session_end: "Session end",
  liquidation: "Liquidated",
  user: "Closed on Hyperliquid",
}

/** Profit green, loss red, nothing plain. */
const tone = (n: number | null) =>
  n === null ? "text-g-3" : n > 0 ? "text-(--g-st-done-text)" : n < 0 ? "text-(--g-danger)" : "text-g-2"

const percentOf = (part: number, whole: number) =>
  whole ? `${part >= 0 ? "+" : ""}${((part / whole) * 100).toFixed(2)}%` : "0%"


const timeFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })

/**
 * The group chat's trading session beside it: the agents trading
 * Hyperliquid perps on their own from a budget, in roles, on paper or live.
 * While one runs (or after it ended): the balance, what's been made, lost and
 * traded, its open positions and its trades; stopped from here. With none
 * running, the form that starts one.
 */
export function TradingSessionPanel({ teamChatId, onClose }: { teamChatId: string; onClose?: () => void }) {
  const { session, query: current } = useTradingSession(teamChatId)
  // A new one after the last ended.
  // Back from hiring an agent: the form it was left on, new or changing the running one.
  const [kept] = React.useState(() => keptDraft<KeptForm>(teamChatId))
  const [starting, setStarting] = React.useState(() => !!kept && !kept.editing)
  // The group's sessions ("list"), or a past one opened from it (its id); null: the latest.
  const [browsing, setBrowsing] = React.useState<"list" | string | null>(null)
  // Changing the running session's settings.
  const [editing, setEditing] = React.useState(() => !!kept?.editing)
  const latest = () => {
    setBrowsing(null)
    setStarting(false)
    setEditing(false)
  }
  const running = session && session.status !== "ended"
  // A session just started (or its settings saved): straight to the live view (the app sidebar folds away, the chat beside it), this panel closed.
  const setLiveView = useSessionStore((s) => s.setLiveView)
  const { setOpen: setSidebarOpen, isMobile } = useSidebar()
  const watchLive = () => {
    setStarting(false)
    setLiveView(teamChatId, { live: true, chatHidden: false })
    if (!isMobile) setSidebarOpen(false)
    onClose?.()
  }
  const request = useSessionStore((s) => s.strategyRequest)
  const requestStrategy = useSessionStore((s) => s.requestStrategy)
  const asked = request?.teamChatId === teamChatId ? request.n : null

  // A strategy picked in Playbooks: the form, filled with it (StartForm takes it from there).
  const [seen, setSeen] = React.useState<number | null>(null)
  if (asked !== null && asked !== seen && !current.isPending) {
    setSeen(asked)
    if (session && !running) setStarting(true)
  }
  // Not while one runs: it can't start then.
  React.useEffect(() => {
    if (asked === null || current.isPending || !running) return
    requestStrategy(null)
    toast.add({ title: "This group is trading now", description: "Stop its session first, then start the strategy." })
  }, [asked, current.isPending, running, requestStrategy])

  return (
    <section aria-label="Trading session" className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-3 border-b border-border px-4">
        {/* The icon, then what it is over whether it's working and paper or live. */}
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-[var(--g-r-lg)] bg-foreground/[0.05] text-g-2"
        >
          <ChartCandlestickIcon className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate t-body-strong leading-tight text-g-1">Trading session</h2>
          {session && !starting && (
            <span className="flex items-center gap-1.5 text-[11px] leading-4 text-g-4">
              {running && session.status !== "paused" && <WorkingDot />}
              {session.status === "funding" ? (
                <span className="font-medium text-(--g-st-working-text)">waiting for USDC</span>
              ) : session.status === "paused" ? (
                <span className="font-medium text-g-2">paused</span>
              ) : running ? (
                <span className="font-medium text-(--g-st-working-text)">working</span>
              ) : (
                "ended"
              )}
              <span aria-hidden="true">·</span>
              {session.mode === "paper" ? "Paper" : "Live"}
            </span>
          )}
        </div>
        <span className="ml-auto flex items-center gap-1">
          {session?.status === "running" && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label="Change its settings"
                    aria-pressed={editing}
                    className={cn(ICON, editing && "bg-foreground/[0.06] text-g-1")}
                    onClick={() => (editing ? setEditing(false) : (latest(), setEditing(true)))}
                  />
                }
              >
                <SlidersHorizontalIcon className="size-4" />
              </TooltipTrigger>
              <TooltipContent>Change its settings</TooltipContent>
            </Tooltip>
          )}
          {session && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label="All sessions"
                    aria-pressed={browsing !== null}
                    className={cn(ICON, browsing !== null && "bg-foreground/[0.06] text-g-1")}
                    onClick={() => (browsing === null ? setBrowsing("list") : latest())}
                  />
                }
              >
                <HistoryIcon className="size-4" />
              </TooltipTrigger>
              <TooltipContent>All sessions</TooltipContent>
            </Tooltip>
          )}
          {onClose && (
            <button type="button" aria-label="Hide the trading session" className={ICON} onClick={onClose}>
              <XIcon className="size-4" />
            </button>
          )}
        </span>
      </header>
      {/* Its actions on a row of their own under the header, the width of the panel: room to breathe. */}
      {session && !starting && !editing && browsing === null && (
        <div className="shrink-0 border-b border-border px-4 py-3">
          <SessionActions teamChatId={teamChatId} session={session} onNew={() => setStarting(true)} />
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 [scrollbar-width:thin]">
        {current.isPending ? (
          <div className="flex flex-col gap-3 py-4">
            <Skeleton className="h-24 rounded-lg" />
            <Skeleton className="h-40 rounded-lg" />
          </div>
        ) : current.isError ? (
          <p className="py-4 t-side text-g-3">{errorInfo(current.error).message}</p>
        ) : editing && session?.status === "running" ? (
          <StartForm
            key={session.id}
            teamChatId={teamChatId}
            editing={session}
            // Saved: back to the live view, as after starting one.
            onStarted={() => {
              setEditing(false)
              watchLive()
            }}
            onCancel={() => setEditing(false)}
          />
        ) : browsing === "list" ? (
          <SessionList
            teamChatId={teamChatId}
            currentId={session?.id ?? null}
            onOpen={(id) => (id === session?.id ? latest() : setBrowsing(id))}
          />
        ) : browsing !== null ? (
          <PastSession
            teamChatId={teamChatId}
            id={browsing}
            onBack={() => setBrowsing("list")}
          />
        ) : session && !starting ? (
          <Overview session={session} />
        ) : (
          <StartForm
            teamChatId={teamChatId}
            onStarted={(started) => (started?.status === "funding" ? setStarting(false) : watchLive())}
            onCancel={session ? () => setStarting(false) : undefined}
          />
        )}
      </div>
    </section>
  )
}

function Overview({ session }: { session: TradingSession }) {
  if (session.status === "funding" && session.funding) return <Funding session={session} funding={session.funding} />
  return <Figures session={session} />
}

/** The steps of a live session's funding, and where it is. */
const FUNDING_STEPS = [
  { key: "waiting", label: "USDC arrives on Base" },
  { key: "crediting", label: "Moved to Hyperliquid" },
  { key: "done", label: "Trading starts" },
] as const

/**
 * A live session waiting for its money: where to send the USDC (the wallet,
 * on Base, as the deposit card shows it), and the steps after it, which the
 * team does on its own.
 */
function Funding({ session, funding }: { session: TradingSession; funding: SessionFunding }) {
  const now = useNow()
  const at = funding.stage === "waiting" ? 0 : 1
  return (
    <div className="flex flex-col gap-4 py-4">
      <p className="t-side text-g-2">
        To trade live with {money(session.budgetUsd)}, send <strong className="text-g-1">{funding.amountUsd} USDC on Base</strong>{" "}
        to your wallet. Once it&apos;s there, it&apos;s moved to your Hyperliquid account and trading starts: nothing else to do.
      </p>
      {funding.stage === "waiting" && (
        <WalletDeposit
          deposit={{
            walletApp: "privy",
            address: funding.address,
            chain: { key: "base", name: funding.network, family: "base", mainnet: true },
            token: { symbol: "USDC" },
          }}
        />
      )}
      <ol className="flex flex-col gap-2">
        {FUNDING_STEPS.map((step, i) => (
          <li key={step.key} className="flex items-center gap-2.5 t-side">
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium",
                i < at ? "bg-(--g-st-done-soft) text-(--g-st-done)" : i === at ? "bg-primary/15 text-primary" : "bg-foreground/[0.06] text-g-4",
              )}
            >
              {i < at ? <CheckIcon className="size-3" /> : i === at ? <Spinner className="size-3" /> : i + 1}
            </span>
            <span className={i <= at ? "text-g-1" : "text-g-4"}>{step.label}</span>
            {i === 1 && funding.link && (
              <a href={funding.link} target="_blank" rel="noreferrer" className="t-meta text-(--g-accent-text) hover:underline">
                Transaction
              </a>
            )}
          </li>
        ))}
      </ol>
      {funding.error && <p className="t-meta text-(--g-danger)">{funding.error} Trying again shortly.</p>}
      {funding.stage === "waiting" && (
        <p className="t-meta text-g-3">
          Waiting {span(Math.max(0, new Date(funding.waitsUntil).getTime() - now))} more. Stop the session to call it off.
        </p>
      )}
    </div>
  )
}

function Figures({ session }: { session: TradingSession }) {
  const { book } = session
  const running = session.status !== "ended"
  const open = session.trades.filter((t) => t.status === "open")
  const closed = session.trades.filter((t) => t.status === "closed")
  const made = closed.reduce((s, t) => s + Math.max(0, t.pnlUsd ?? 0), 0)
  const lost = closed.reduce((s, t) => s + Math.min(0, t.pnlUsd ?? 0), 0)
  const waiting = session.proposals.filter((p) => p.status === "pending")
  const reviewed = session.proposals.filter((p) => p.status !== "pending")
  const watching = session.watches.filter((w) => w.status === "watching")
  const now = useNow()
  const { agents } = useWorkspace()

  const rows: [string, React.ReactNode, string?][] = [
    ["Put up", money(book.budgetUsd)],
    ["Made", signed(made), tone(made)],
    ["Lost", signed(lost), tone(lost)],
    ["Open P&L", signed(book.unrealisedPnlUsd), tone(book.unrealisedPnlUsd)],
    ["Fees", money(book.feesUsd)],
    ["Traded", money(book.volumeUsd)],
    ["In positions", money(book.marginUsedUsd)],
    ["Free to trade", money(book.availableUsd)],
    ["Trades", `${book.closed} closed · ${book.wins} won, ${book.losses} lost`],
    ["Team woken", `${session.rounds} times · checks in after ${session.roundMinutes}m quiet`],
  ]

  return (
    <>
      {!running && (
        <>
          <SessionReceipt session={session} />
          <div className="pb-4">
            <DownloadReceipt session={session} />
          </div>
          {session.equity.length > 1 && (
            <Section title="Balance over time" aside={money(book.equityUsd)}>
              <EquityLine points={session.equity} budget={book.budgetUsd} />
            </Section>
          )}
        </>
      )}
      {running && (
        <>
          <Section
            title="Balance"
            aside={
              <span className={cn("tabular-nums", tone(book.totalPnlUsd))}>
                {percentOf(book.totalPnlUsd, book.budgetUsd)}
              </span>
            }
          >
            <div className="flex items-baseline gap-2">
              <span className="t-title text-g-1 tabular-nums">{money(book.equityUsd)}</span>
              <span className={cn("t-label tabular-nums", tone(book.totalPnlUsd))}>{signed(book.totalPnlUsd)}</span>
            </div>
            <span className="t-meta text-g-3">
              {session.status === "paused" && session.pausedAt
                ? `Paused · ${span(new Date(session.endsAt).getTime() - new Date(session.pausedAt).getTime())} left when it continues`
                : running
                ? `${span(new Date(session.endsAt).getTime() - now)} left · ends ${timeFormat.format(new Date(session.endsAt))}`
                : `${session.endReason ? ENDED[session.endReason] : "Ended"} · ${timeFormat.format(new Date(session.endedAt ?? session.endsAt))}`}
            </span>
            <EquityLine points={session.equity} budget={book.budgetUsd} />
          </Section>

          <Section title="Figures" aside={`${book.closed} closed`}>
            <dl className="flex flex-col">
              {rows.map(([label, value, className]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 py-1">
                  <dt className="t-side text-g-3">{label}</dt>
                  <dd className={cn("t-side tabular-nums", className ?? "text-g-1")}>{value}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section title="Open positions" aside={open.length}>
            {open.length ? (
              <TradeList trades={open} />
            ) : (
              <p className="t-side text-g-3">No positions open.</p>
            )}
          </Section>
        </>
      )}

      {waiting.length > 0 && (
        <Section title="Waiting for review" aside={waiting.length}>
          <ProposalList proposals={waiting} />
        </Section>
      )}

      {watching.length > 0 && (
        <Section title="Watching" aside={watching.length}>
          <ul className="-mx-2 flex flex-col divide-y divide-border/60">
            {watching.map((w) => (
              <li key={w.id} className="flex flex-col gap-1 px-2 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="t-body-strong text-g-1">{w.market.replace(/^[^:]*:/, "")}</span>
                  <SideBadge isLong={w.side === "long"} />
                  <span className="ml-auto t-meta text-g-3 tabular-nums">
                    {w.trigger} {price(w.price)}
                  </span>
                </div>
                <p className="line-clamp-2 t-meta text-g-3">
                  {w.by && <span className="text-g-2">{displayName(w.by)}: </span>}
                  {w.note}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {reviewed.length > 0 && (
        <Section title="Reviewed" aside={reviewed.length} defaultOpen={running && waiting.length + open.length === 0}>
          <ProposalList proposals={reviewed} />
        </Section>
      )}

      {closed.length > 0 && (
        <Section title="Closed trades" aside={closed.length} defaultOpen={running && open.length === 0}>
          <TradeList trades={closed} />
        </Section>
      )}

      <Section title="Crew" aside={session.members.length} defaultOpen={false}>
        <ul className="-mx-2 flex flex-col divide-y divide-border/60">
          {session.members.map((m) => (
            <li key={m.id} className="flex gap-2.5 px-2 py-2">
              <AgentAvatar
                name={m.name}
                avatar={agents.find((a) => a.id === m.id)?.avatar}
                className="mt-0.5 size-7 shrink-0"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="t-label text-g-1">
                  {displayName(m.name)} <span className="t-meta text-g-3">· {ROLE_NAMES[m.role]}</span>
                </span>
                <p className="t-meta text-g-3">{m.brief}</p>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Limits" aside={session.rules.markets.join(", ") || "Scout picks"} defaultOpen={false}>
        <dl className="flex flex-col">
          {(
            [
              ["Markets", session.rules.markets.join(", ") || "None yet: the scout picks"],
              ["Leverage, at most", `${session.rules.maxLeverage}x`],
              ["Open at once", session.rules.maxOpenPositions],
              ["Stop loss", `${session.rules.stopLossPercent}% of a trade's margin`],
              ["Per trade, at most", `${session.rules.maxTradePercent}% of what's put up`],
              ["Ends if down", `${session.rules.maxDrawdownPercent}%`],
              ...(session.rules.riskLevel !== undefined
                ? ([["Risk level", `${session.rules.riskLevel}% · ${riskName(session.rules.riskLevel)}`]] as const)
                : []),
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 py-1">
              <dt className="t-side text-g-3">{label}</dt>
              <dd className="t-side text-right text-g-1 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <div className="h-4 shrink-0" />
    </>
  )
}


/** The balance over the session, as a line against what was put up. */
function EquityLine({ points, budget }: { points: TradingSession["equity"]; budget: number }) {
  if (points.length < 2) return null
  const W = 280
  const H = 56
  const values = points.map((p) => p.equityUsd)
  const low = Math.min(budget, ...values)
  const high = Math.max(budget, ...values)
  const range = high - low || 1
  const y = (v: number) => H - 2 - ((v - low) / range) * (H - 4)
  const x = (i: number) => (i / (points.length - 1)) * W
  const path = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")
  const last = values[values.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 h-14 w-full" role="img" aria-label="Balance over the session">
      <line x1="0" x2={W} y1={y(budget)} y2={y(budget)} className="stroke-border" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <path
        d={path}
        fill="none"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        className={last >= budget ? "stroke-(--g-st-done)" : "stroke-(--g-danger)"}
      />
    </svg>
  )
}

const DECIDED: Record<SessionProposal["status"], [string, string]> = {
  pending: ["Waiting", "text-g-3"],
  approved: ["Approved", "text-(--g-st-done-text)"],
  rejected: ["Rejected", "text-(--g-danger)"],
  expired: ["Expired", "text-g-3"],
  failed: ["Couldn't open", "text-(--g-danger)"],
}

/** Trades the traders proposed: what, why, and how the risk manager decided. */
function ProposalList({ proposals }: { proposals: SessionProposal[] }) {
  return (
    <ul className="-mx-2 flex flex-col divide-y divide-border/60">
      {proposals.map((p) => {
        const [label, color] = DECIDED[p.status]
        return (
          <li key={p.id} className="flex flex-col gap-1 px-2 py-2.5">
            <div className="flex items-center gap-2">
              <span className="t-body-strong text-g-1">{p.market.replace(/^[^:]*:/, "")}</span>
              <SideBadge isLong={p.side === "long"} leverage={p.leverage} />
              <span className={cn("ml-auto t-label", color)}>{label}</span>
            </div>
            <p className="t-meta text-g-3 tabular-nums">
              {money(p.marginUsd)} margin{p.stopLoss !== null && ` · stop ${price(p.stopLoss)}`}
              {p.takeProfit !== null && ` · target ${price(p.takeProfit)}`}
            </p>
            <p className="line-clamp-2 t-meta text-g-3">
              {p.by && <span className="text-g-2">{displayName(p.by)}: </span>}
              {p.reason}
            </p>
            {p.reviewNote && (
              <p className="line-clamp-3 t-meta text-g-3">
                {p.reviewer && <span className="text-g-2">{displayName(p.reviewer)}: </span>}
                {p.reviewNote}
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function TradeList({ trades }: { trades: SessionTrade[] }) {
  return (
    <ul className="-mx-2 flex flex-col divide-y divide-border/60">
      {trades.map((t) => (
        <TradeRow key={t.id} trade={t} />
      ))}
    </ul>
  )
}

function TradeRow({ trade: t }: { trade: SessionTrade }) {
  const open = t.status === "open"
  return (
    <li className="flex flex-col gap-1 px-2 py-2.5">
      <div className="flex items-center gap-2">
        <span className="t-body-strong text-g-1">{t.market.replace(/^[^:]*:/, "")}</span>
        <SideBadge isLong={t.side === "long"} leverage={t.leverage} />
        <span className={cn("ml-auto t-label tabular-nums", tone(t.pnlUsd))}>
          {t.pnlUsd === null ? "--" : signed(t.pnlUsd)}
        </span>
      </div>
      <p className="t-meta text-g-3 tabular-nums">
        {money(t.marginUsd)} margin · {price(t.entryPrice)} →{" "}
        {open ? (t.price === null ? "--" : price(t.price)) : t.exitPrice === null ? "--" : price(t.exitPrice)}
        {open
          ? ` · stop ${price(t.stopLoss)}${t.takeProfit ? ` · target ${price(t.takeProfit)}` : ""}`
          : t.closedBy
            ? ` · ${CLOSED_BY[t.closedBy] ?? t.closedBy}`
            : ""}
      </p>
      {(t.reason || t.agent) && (
        <p className="line-clamp-2 t-meta text-g-3">
          {t.agent && <span className="text-g-2">{displayName(t.agent.name)}: </span>}
          {t.reason}
        </p>
      )}
    </li>
  )
}

/** A button in the header's group: an icon and a word, like the chat header's Session | Chat View | Live View. */
function Action({
  label,
  icon,
  danger,
  ...props
}: { label: string; icon: React.ReactNode; danger?: boolean } & Omit<
  React.ComponentProps<typeof Button>,
  "size" | "variant" | "children"
>) {
  // An icon, named on hover (and to screen readers): the row has room for them all.
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={label}
            className={cn("flex-1", danger && "text-destructive hover:bg-destructive/10 hover:text-destructive")}
            {...props}
          />
        }
      >
        {icon}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** An outlined button in the danger colour: stopping or deleting a session. */
const DANGER_OUTLINE =
  "border-destructive/50 text-destructive hover:border-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:border-destructive focus-visible:ring-destructive/20 dark:border-destructive/50 dark:bg-transparent dark:hover:bg-destructive/15"

/** Pausing, continuing and stopping a session: each puts what it became in the cache and says so. */
function useSessionControls(teamChatId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const put = (data: TradingSession) =>
    queryClient.setQueryData(trpc.tradingSessions.current.queryKey({ organisationId: organisation.id, teamChatId }), data)
  const stop = useMutation(
    trpc.tradingSessions.stop.mutationOptions({
      onSuccess: (data) => {
        put(data)
        toast.add({ title: "Session stopped", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't stop it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  // Paused: the crew waits and the clock stops; its positions keep their stops.
  const pause = useMutation(
    trpc.tradingSessions.pause.mutationOptions({
      onSuccess: (data) => {
        put(data)
        toast.add({ title: "Session paused", description: "Open positions keep their stops. Continue when you're ready.", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't pause it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const carryOn = useMutation(
    trpc.tradingSessions.continue.mutationOptions({
      onSuccess: (data) => {
        put(data)
        toast.add({ title: "Session continued", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't continue it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return { stop, pause, carryOn, ids: (session: TradingSession) => ({ organisationId: organisation.id, id: session.id }) }
}

/** What stopping does, for the question before it. */
function stopWords(session: TradingSession) {
  const open = session.trades.filter((t) => t.status === "open").length
  const positions = open === 1 ? "its open position" : `its ${open} open positions`
  return open
    ? `The team stops trading, and ${positions} ${open === 1 ? "is" : "are"} closed at the price now. You'll get its result.`
    : "The team stops trading now. You'll get its result."
}

/**
 * On the live view's top bar, beside "Hide the chat": pause or continue,
 * and stop (it asks first), as two icons in one small box. Nothing while
 * the session is over, waiting for USDC, or closing.
 */
export function LiveControls({ teamChatId, session }: { teamChatId: string; session: TradingSession }) {
  const { stop, pause, carryOn, ids } = useSessionControls(teamChatId)
  const [asking, setAsking] = React.useState(false)
  const busy = stop.isPending || pause.isPending || carryOn.isPending
  if (session.status !== "running" && session.status !== "paused") return null
  const paused = session.status === "paused"
  return (
    <>
      <div
        role="group"
        aria-label="Session controls"
        className="flex shrink-0 items-center overflow-hidden rounded-lg border border-white/10 bg-white/[0.04]"
      >
        <LiveButton
          label={paused ? "Continue" : "Pause"}
          disabled={busy}
          onClick={() => (paused ? carryOn.mutate(ids(session)) : pause.mutate(ids(session)))}
        >
          {pause.isPending || carryOn.isPending ? <Spinner /> : paused ? <PlayIcon className="fill-current" /> : <PauseIcon className="fill-current" />}
        </LiveButton>
        <span aria-hidden className="h-4 w-px bg-white/10" />
        <LiveButton label="Stop" danger disabled={busy} onClick={() => setAsking(true)}>
          <SquareIcon className="fill-current" />
        </LiveButton>
      </div>

      <AlertDialog open={asking} onOpenChange={(open) => !open && !busy && setAsking(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop this session?</AlertDialogTitle>
            <AlertDialogDescription>{stopWords(session)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it running</AlertDialogCancel>
            <AlertDialogAction
              variant="outline"
              className={DANGER_OUTLINE}
              disabled={busy}
              onClick={() => stop.mutate(ids(session), { onSuccess: () => setAsking(false) })}
            >
              {stop.isPending ? <Spinner data-icon="inline-start" /> : <SquareIcon data-icon="inline-start" />}
              Stop session
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** One icon in LiveControls, named on hover. */
function LiveButton({
  label,
  danger,
  children,
  ...props
}: { label: string; danger?: boolean; children: React.ReactNode } & Omit<React.ComponentProps<"button">, "children">) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              "flex size-8 items-center justify-center text-white/70 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:bg-white/10 disabled:opacity-50 [&_svg]:size-3.5",
              danger && "hover:text-red-400",
            )}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * In the header, as icons: stop the session (or start a new one once
 * it's over), save it as a strategy, delete it. Stop and delete ask first.
 */
function SessionActions({
  teamChatId,
  session,
  onNew,
  onDeleted,
}: {
  teamChatId: string
  session: TradingSession
  /** Sets up a new session; absent for a past one opened from the list (only save and delete there). */
  onNew?: () => void
  onDeleted?: () => void
}) {
  const openCount = session.trades.filter((t) => t.status === "open").length
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  // "replace": stop this one, then set up a new one.
  const [asking, setAsking] = React.useState<"stop" | "replace" | "delete" | null>(null)
  const running = session.status !== "ended"
  const ids = { organisationId: organisation.id, id: session.id }

  const { stop, pause, carryOn } = useSessionControls(teamChatId)
  const remove = useMutation(
    trpc.tradingSessions.remove.mutationOptions({
      onSuccess: async () => {
        // The thread as it is now first, then the session (the chat reloads when it changes).
        await queryClient.invalidateQueries(trpc.conversations.get.queryFilter())
        await queryClient.invalidateQueries(trpc.tradingSessions.current.queryFilter())
        await queryClient.invalidateQueries(trpc.tradingSessions.history.queryFilter())
        setAsking(null)
        toast.add({ title: "Session deleted", type: "success" })
        onDeleted?.()
      },
      onError: (error) => toast.add({ title: "Couldn't delete it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  // Stopped, or ended on a problem (the network, a model): it can go on for the time it had left.
  const resumable = session.status === "ended" && (session.endReason === "stopped" || session.endReason === "failed")
  const resume = useMutation(
    trpc.tradingSessions.resume.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(trpc.tradingSessions.current.queryKey({ organisationId: organisation.id, teamChatId }), data)
        void queryClient.invalidateQueries(trpc.tradingSessions.history.queryFilter())
        toast.add({ title: "Session resumed", description: "The team picks up where it left off.", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't resume it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const busy = stop.isPending || remove.isPending || resume.isPending || pause.isPending || carryOn.isPending
  const positions = openCount === 1 ? "its open position" : `its ${openCount} open positions`

  return (
    <>
      <ButtonGroup aria-label="Session actions" className="w-full">
        {onNew && (
          <Action
            label="New Trade"
            icon={<PlusIcon />}
            disabled={busy}
            // Running: it's stopped first, once the user says so.
            onClick={() =>
              session.status === "running" || session.status === "paused" || session.status === "funding"
                ? setAsking("replace")
                : onNew()
            }
          />
        )}
        {onNew && session.status === "running" ? (
          <Action
            label="Pause"
            icon={pause.isPending ? <Spinner /> : <PauseIcon />}
            disabled={busy}
            onClick={() => pause.mutate(ids)}
          />
        ) : onNew && session.status === "paused" ? (
          <Action
            label="Continue"
            icon={carryOn.isPending ? <Spinner /> : <PlayIcon />}
            disabled={busy}
            onClick={() => carryOn.mutate(ids)}
          />
        ) : null}
        {onNew && session.status === "ending" ? (
          <Action label="Closing…" icon={<Spinner />} disabled />
        ) : onNew && running ? (
          <Action
            label={session.status === "funding" ? "Call it off" : "Stop"}
            icon={<SquareIcon />}
            danger
            disabled={busy}
            onClick={() => setAsking("stop")}
          />
        ) : onNew && resumable ? (
          <Action
            label="Resume: pick up where it left off"
            icon={resume.isPending ? <Spinner /> : <PlayIcon />}
            disabled={busy}
            onClick={() => resume.mutate(ids)}
          />
        ) : null}
        <SaveStrategyButton session={session} disabled={busy} className="flex-1" />
        <Action
          label="Delete"
          icon={<Trash2Icon />}
          danger
          disabled={busy || session.status === "ending"}
          onClick={() => setAsking("delete")}
        />
      </ButtonGroup>

      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && !busy && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking === "delete"
                ? "Delete this trade session?"
                : asking === "replace"
                  ? "Stop it and start a new trade?"
                  : "Stop this session?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "replace"
                ? `This session is stopped and replaced with a new one: the team stops trading${
                    openCount ? `, ${positions} ${openCount === 1 ? "is" : "are"} closed at the price now,` : ""
                  } and you'll get its result. Then you set up the new one.`
                : asking === "delete"
                ? `Its trades and results, and everything the team said in the chat while it ran, are deleted.${
                    running && openCount > 0
                      ? ` It's stopped first, and ${positions} ${openCount === 1 ? "is" : "are"} closed at the price now.`
                      : running
                        ? " It's stopped first."
                        : ""
                  } This can't be undone.`
                : stopWords(session)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{asking === "delete" ? "Keep it" : "Keep it running"}</AlertDialogCancel>
            <AlertDialogAction
              variant="outline"
              className={DANGER_OUTLINE}
              disabled={busy}
              onClick={() =>
                asking === "delete"
                  ? remove.mutate(ids)
                  : stop.mutate(ids, {
                      onSuccess: () => {
                        setAsking(null)
                        if (asking === "replace") onNew?.()
                      },
                    })
              }
            >
              {busy ? (
                <Spinner data-icon="inline-start" />
              ) : asking === "delete" ? (
                <Trash2Icon data-icon="inline-start" />
              ) : (
                <SquareIcon data-icon="inline-start" />
              )}
              {asking === "delete" ? "Delete Trade Session" : asking === "replace" ? "Stop and start new" : "Stop session"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** The group's sessions, newest first, like a chat's history: open one to look back at it. */
function SessionList({
  teamChatId,
  currentId,
  onOpen,
}: {
  teamChatId: string
  currentId: string | null
  onOpen: (id: string) => void
}) {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  const list = useQuery(trpc.tradingSessions.history.queryOptions({ organisationId: organisation.id, teamChatId }))
  if (list.isPending)
    return (
      <div className="flex flex-col gap-2 py-4">
        {[0, 1, 2].map((n) => (
          <Skeleton key={n} className="h-14 rounded-lg" />
        ))}
      </div>
    )
  if (list.isError) return <p className="py-4 t-side text-g-3">{errorInfo(list.error).message}</p>
  return (
    <div className="flex flex-col py-3">
      <h3 className="px-1 pb-2 t-caption text-g-4">Sessions · {list.data.length}</h3>
      <ul className="flex flex-col">
        {list.data.map((s) => (
          <li key={s.id}>
            <SessionRow session={s} latest={s.id === currentId} onOpen={() => onOpen(s.id)} />
          </li>
        ))}
      </ul>
    </div>
  )
}

const ENDED_WORDS: Record<NonNullable<TradingSessionSummary["endReason"]>, string> = {
  time: "ran its time",
  drawdown: "hit its loss limit",
  stopped: "stopped",
  failed: "ran into a problem",
  unfunded: "never got its USDC",
}

function SessionRow({ session: s, latest, onOpen }: { session: TradingSessionSummary; latest: boolean; onOpen: () => void }) {
  const running = s.status !== "ended"
  const pnl = s.result?.totalPnlUsd ?? null
  const started = new Date(s.startedAt)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left outline-hidden transition-colors hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.04]"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate t-side text-g-1">
          {started.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ·{" "}
          {started.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
        </span>
        <span className="flex items-center gap-1.5 text-[11px] leading-4 text-g-4">
          {s.status === "paused" ? (
            <span className="font-medium text-g-2">paused</span>
          ) : running ? (
            <>
              <WorkingDot />
              <span className="font-medium text-(--g-st-working-text)">working</span>
            </>
          ) : (
            (s.endReason && ENDED_WORDS[s.endReason]) || "ended"
          )}
          <span aria-hidden="true">·</span>
          {s.mode === "paper" ? "Paper" : "Live"} · {money(s.budgetUsd)}
          {latest && <span className="rounded-full bg-foreground/[0.06] px-1.5 text-g-3">Latest</span>}
        </span>
      </div>
      {pnl !== null && (
        <span className={cn("t-side tabular-nums", tone(pnl))}>
          {signed(pnl)}
        </span>
      )}
      <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-g-4" />
    </button>
  )
}

/** A past session, opened from the list: as it ended, with save and delete. */
function PastSession({ teamChatId, id, onBack }: { teamChatId: string; id: string; onBack: () => void }) {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  const found = useQuery(trpc.tradingSessions.get.queryOptions({ organisationId: organisation.id, id }))
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-3 border-b border-border py-3">
        <button
          type="button"
          onClick={onBack}
          className="-ml-1 flex w-fit items-center gap-1.5 rounded-md px-1 t-side text-g-3 outline-hidden hover:text-g-1 focus-visible:text-g-1"
        >
          <ArrowLeftIcon className="size-4" />
          All sessions
        </button>
        {found.data && (
          <>
            <p className="t-meta text-g-4">
              {new Date(found.data.startedAt).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}{" "}
              · {found.data.mode === "paper" ? "Paper" : "Live"}
            </p>
            <SessionActions teamChatId={teamChatId} session={found.data} onDeleted={onBack} />
          </>
        )}
      </div>
      {found.isPending ? (
        <div className="flex flex-col gap-3 py-4">
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-40 rounded-lg" />
        </div>
      ) : found.isError ? (
        <p className="py-4 t-side text-g-3">{errorInfo(found.error).message}</p>
      ) : (
        <Overview session={found.data} />
      )}
    </div>
  )
}

type Draft = {
  mode: "paper" | "live" | ""
  budget: string
  hours: string
  markets: string[]
  maxLeverage: string
  stopLossPercent: string
  maxOpenPositions: string
  maxTradePercent: string
  maxDrawdownPercent: string
  /** 0 to 100, or "" for none. */
  riskLevel: string
  roles: Record<string, SessionRole | "none">
  /** What each agent is there to do: the role's own words until the user changes them. */
  briefs: Record<string, string>
}

const EMPTY: Draft = {
  mode: "paper",
  budget: "",
  hours: "",
  markets: [],
  maxLeverage: "",
  stopLossPercent: "",
  maxOpenPositions: "",
  maxTradePercent: "",
  maxDrawdownPercent: "",
  riskLevel: "",
  roles: {},
  briefs: {},
}

const NUMBER = /^\d+(\.\d+)?$/
const WHOLE = /^\d+$/

/** The form filled in with a running session, to change it. */
function draftOf(s: TradingSession): Draft {
  return {
    mode: s.mode,
    budget: String(s.budgetUsd),
    hours: String(+((new Date(s.endsAt).getTime() - new Date(s.startedAt).getTime()) / 3_600_000).toFixed(2)),
    markets: s.rules.markets,
    maxLeverage: String(s.rules.maxLeverage),
    stopLossPercent: String(s.rules.stopLossPercent),
    maxOpenPositions: String(s.rules.maxOpenPositions),
    maxTradePercent: String(s.rules.maxTradePercent),
    maxDrawdownPercent: String(s.rules.maxDrawdownPercent),
    riskLevel: s.rules.riskLevel === undefined ? "" : String(s.rules.riskLevel),
    roles: Object.fromEntries(s.members.map((m) => [m.id, m.role])),
    briefs: Object.fromEntries(s.members.map((m) => [m.id, m.brief])),
  }
}

/** Starts a session: every limit is the user's to set (the backend checks their bounds). */
function StartForm({
  teamChatId,
  editing,
  onStarted,
  onCancel,
}: {
  teamChatId: string
  /** A running session to change instead: filled in with it; its money and mode stay as they are. */
  editing?: TradingSession
  /** Given the session it started (or changed). */
  onStarted: (session?: TradingSession) => void
  onCancel?: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const { members: everyone } = useTeamChat(teamChatId)
  const members = everyone
  // Back from hiring an agent: as it was left (only for the same form).
  const [restored] = React.useState(() => {
    const kept = keptDraft<KeptForm>(teamChatId)
    return kept && (kept.editing ?? null) === (editing?.id ?? null) ? kept.draft : null
  })
  const [d, setD] = React.useState<Draft>(() => restored ?? (editing ? draftOf(editing) : EMPTY))
  // Kept only for the way back from hiring an agent.
  React.useEffect(() => dropDraft(teamChatId), [teamChatId])
  const pathname = usePathname()
  const set = (patch: Partial<Draft>) => setD((now) => ({ ...now, ...patch }))
  const strategies = useTradingStrategies()
  const [from, setFrom] = React.useState<string | null>(null)
  const request = useSessionStore((s) => s.strategyRequest)
  const requestStrategy = useSessionStore((s) => s.requestStrategy)
  const update = useMutation(
    trpc.tradingSessions.update.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(trpc.tradingSessions.current.queryKey({ organisationId: organisation.id, teamChatId }), data)
        toast.add({ title: "Settings changed", description: "The team works to them from now on.", type: "success" })
        onStarted()
      },
      onError: (error) => toast.add({ title: "Couldn't change them", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const start = useMutation(
    trpc.tradingSessions.start.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(trpc.tradingSessions.current.queryKey({ organisationId: organisation.id, teamChatId }), data)
        toast.add(
          data.status === "funding"
            ? { title: "Waiting for USDC", description: `Send ${data.funding?.amountUsd} USDC on Base: the team takes it from there.` }
            : { title: data.mode === "paper" ? "Paper session started" : "Live session started", type: "success" },
        )
        onStarted(data)
      },
      onError: (error) => toast.add({ title: "Couldn't start it", description: errorInfo(error).message, type: "error" }),
    }),
  )

  // Filled from a strategy: down to the start button, so it's in sight (the form is long).
  const submitRow = React.useRef<HTMLDivElement>(null)
  const [filled, setFilled] = React.useState(0)
  React.useEffect(() => {
    if (!filled) return
    const frame = requestAnimationFrame(() => submitRow.current?.scrollIntoView({ behavior: "smooth", block: "end" }))
    return () => cancelAnimationFrame(frame)
  }, [filled])

  /** Fills the form with a strategy: its money, length, limits, and each role's words (roles stay as they are). */
  const startFrom = (strategy: TradingStrategy) => {
    setFrom(strategy.id)
    setFilled((n) => n + 1)
    setD((now) => {
      const briefs: Record<string, string> = {}
      for (const a of members) {
        const role = now.roles[a.id] ?? DEFAULT_ROLES[a.name.toLowerCase()]
        if (role && role !== "none") briefs[a.id] = strategy.briefs[role] ?? ROLE_BRIEFS[role]
      }
      return {
        ...now,
        budget: String(strategy.budgetUsd),
        hours: String(+(strategy.minutes / 60).toFixed(2)),
        markets: strategy.rules.markets,
        maxLeverage: String(strategy.rules.maxLeverage),
        stopLossPercent: String(strategy.rules.stopLossPercent),
        maxOpenPositions: String(strategy.rules.maxOpenPositions),
        maxTradePercent: String(strategy.rules.maxTradePercent),
        maxDrawdownPercent: String(strategy.rules.maxDrawdownPercent),
        riskLevel: strategy.rules.riskLevel === undefined ? "" : String(strategy.rules.riskLevel),
        briefs,
      }
    })
  }
  // One picked in Playbooks for this group, once the strategies and members are in.
  const asked = request?.teamChatId === teamChatId ? request : null
  const [taken, setTaken] = React.useState<number | null>(null)
  if (asked && asked.n !== taken && strategies.data && members.length > 0) {
    setTaken(asked.n)
    const strategy = strategies.data.find((s) => s.id === asked.strategyId)
    if (strategy) startFrom(strategy)
  }
  // Taken: done with it, so a later form starts blank.
  React.useEffect(() => {
    if (asked && asked.n === taken) requestStrategy(null)
  }, [asked, taken, requestStrategy])

  const markets = d.markets
  // What the user picked, else the agent's default role; its words, else the role's own.
  // Changing a running one: the group's others sit out until given a seat (one just hired gets its job's).
  const roleOf = (a: { id: string; name: string; role?: string }): SessionRole | "none" | "" =>
    d.roles[a.id] ??
    (editing && !restored ? "none" : (DEFAULT_ROLES[a.name.toLowerCase()] ?? roleFromJob(a.role) ?? ""))
  const briefOf = (a: { id: string; name: string }) => {
    const role = roleOf(a)
    return d.briefs[a.id] ?? (role && role !== "none" ? ROLE_BRIEFS[role] : "")
  }
  const roles = Object.fromEntries(
    members.map((a) => [a.id, roleOf(a)] as const).filter((e): e is [string, SessionRole] => !!e[1] && e[1] !== "none"),
  )
  const missing = [
    !d.mode && "paper or live",
    !NUMBER.test(d.budget) && "the amount",
    !NUMBER.test(d.hours) && "how long",
    !markets.length && !Object.values(roles).includes("scout") && "markets (or a scout)",
    !WHOLE.test(d.maxLeverage) && "leverage",
    !NUMBER.test(d.stopLossPercent) && "stop loss",
    !WHOLE.test(d.maxOpenPositions) && "open positions",
    !NUMBER.test(d.maxTradePercent) && "per trade",
    !NUMBER.test(d.maxDrawdownPercent) && "loss limit",
    !Object.values(roles).includes("trader") && "a trader",
  ].filter((m): m is string => !!m)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (missing.length || !d.mode) return
    if (editing) {
      update.mutate({
        organisationId: organisation.id,
        id: editing.id,
        minutes: Math.round(Number(d.hours) * 60),
        rules: {
          markets,
          maxLeverage: Number(d.maxLeverage),
          stopLossPercent: Number(d.stopLossPercent),
          maxOpenPositions: Number(d.maxOpenPositions),
          maxTradePercent: Number(d.maxTradePercent),
          maxDrawdownPercent: Number(d.maxDrawdownPercent),
          ...(d.riskLevel !== "" && { riskLevel: Number(d.riskLevel) }),
        },
        roles,
        briefs: Object.fromEntries(Object.keys(roles).map((id) => [id, briefOf(members.find((a) => a.id === id)!).trim()])),
      })
      return
    }
    start.mutate({
      organisationId: organisation.id,
      teamChatId,
      mode: d.mode,
      budgetUsd: Number(d.budget),
      minutes: Math.round(Number(d.hours) * 60),
      rules: {
        markets,
        maxLeverage: Number(d.maxLeverage),
        stopLossPercent: Number(d.stopLossPercent),
        maxOpenPositions: Number(d.maxOpenPositions),
        maxTradePercent: Number(d.maxTradePercent),
        maxDrawdownPercent: Number(d.maxDrawdownPercent),
        ...(d.riskLevel !== "" && { riskLevel: Number(d.riskLevel) }),
      },
      roles,
      briefs: Object.fromEntries(members.filter((a) => roles[a.id]).map((a) => [a.id, briefOf(a).trim()])),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  }

  return (
    <form className="flex flex-col" onSubmit={submit}>
      {editing ? (
        <p className="py-4 t-side text-g-3">
          Change how the team trades while it runs, and who does what. New limits hold from the next trade (open
          positions keep their stops), and the team is told in the chat.
        </p>
      ) : (
        <>
          <p className="py-4 text-xs text-g-3">
            Put up USDC and let your team trade Hyperliquid on its own. They find markets, plan trades and check each other
            in the chat, within limits you set.
          </p>
          <StrategyPicker strategies={strategies.data} value={from} onChange={startFrom} />
        </>
      )}

      <Section title="Session" form aside={d.mode ? (d.mode === "paper" ? "Paper" : "Live") : undefined}>
        {editing ? (
          <p className="t-side text-g-3">
            {editing.mode === "paper" ? "Paper" : "Live"} · {money(editing.budgetUsd)} put up. These stay as they are.
          </p>
        ) : (
          <>
            <Choice
              label="Money"
              hint={<Hint text="Paper trades at real Hyperliquid prices with pretend money: nothing leaves your account. Live places real orders with your Hyperliquid account's USDC." />}
              value={d.mode}
              onChange={(mode) => set({ mode })}
              options={[
                { value: "paper", label: "Paper" },
                // Early access: paper only for now (live works underneath, just not offered).
                { value: "live", label: "Live", disabled: LIVE_TRADING_OFF, why: LIVE_TRADING_WHY },
              ]}
            />
            {d.mode && (
              <p className="-mt-6 t-meta text-g-3">
                {d.mode === "paper"
                  ? "Real prices, pretend money: fills at the price now, with Hyperliquid's fees."
                  : "Your Hyperliquid account's USDC, real orders. Markets you already hold outside the session are left alone."}
              </p>
            )}
            <Amount label="Put up" hint="The USDC the team trades with. The balance starts here, and profit and loss are counted against it. $5 at least. Each trade must be worth $10 or more on Hyperliquid (margin times leverage), so a small amount needs leverage: $5 at 2x makes one $10 trade." prefix="$" suffix="USDC" value={d.budget} onChange={(budget) => set({ budget })} />
          </>
        )}
        <Amount
          label="Run for"
          hint={
            editing
              ? "How long the session runs in all, counted from its start: more to run it longer, less to end it sooner. At the end every open position is closed. Up to 72 hours."
              : "How long the session runs. At the end every open position is closed and the result posted in the chat. 15 minutes to 72 hours."
          }
          suffix="hours"
          value={d.hours}
          onChange={(hours) => set({ hours })}
        />
      </Section>

      <Section title="Limits" form>
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1 t-caption text-g-4">
            <label htmlFor="session-markets">Markets</label>
            <Hint text="The Hyperliquid perps the team may trade: type one and press Enter, e.g. BTC or xyz:GOLD. Anything else is refused. Not sure? Leave it empty and give an agent the scout role: it scans Hyperliquid and picks them." />
          </span>
          <MarketTags id="session-markets" value={d.markets} onChange={(markets) => set({ markets })} />
          {!d.markets.length && (
            <p className="t-meta text-g-3">Empty: a scout in the crew picks them, and changes them as the market moves.</p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-8">
          <Amount label="Leverage, at most" hint="The most leverage any trade may use (1 to 50, and never above the market's own limit). A position's size is its margin times its leverage." suffix="x" value={d.maxLeverage} onChange={(maxLeverage) => set({ maxLeverage })} />
          <Amount
            label="Open at once"
            hint="How many positions may be open at the same time, 1 to 10."
            suffix="positions"
            value={d.maxOpenPositions}
            onChange={(maxOpenPositions) => set({ maxOpenPositions })}
          />
        </div>
        <PercentSlider
          label="Stop loss"
          hint="Every trade gets a stop that loses at most this share of its margin: at 3x leverage, 15% is a 5% price move. Agents may set a tighter stop, never a looser one."
          min={1}
          max={90}
          presets={[5, 10, 15, 25, 50]}
          value={d.stopLossPercent}
          onChange={(stopLossPercent) => set({ stopLossPercent })}
          words={(n) =>
            WHOLE.test(d.maxLeverage) && Number(d.maxLeverage) > 0
              ? `of margin · a ${+(n / Number(d.maxLeverage)).toFixed(2)}% price move at ${d.maxLeverage}x`
              : "of margin"
          }
        />
        <PercentSlider
          label="Per trade, at most"
          hint="The most margin one trade may use, as a share of what's put up: at $500 and 30%, $150."
          min={5}
          max={100}
          presets={[10, 25, 50, 100]}
          value={d.maxTradePercent}
          onChange={(maxTradePercent) => set({ maxTradePercent })}
          words={(n) =>
            NUMBER.test(d.budget) ? `of what's put up · $${+((Number(d.budget) * n) / 100).toFixed(2)} of margin` : "of what's put up"
          }
        />
        <PercentSlider
          label="End it if down"
          hint="The session ends itself, closing everything, once the balance falls this far below what was put up: at $500 and 20%, at $400."
          min={5}
          max={100}
          presets={[10, 20, 30, 50]}
          value={d.maxDrawdownPercent}
          onChange={(maxDrawdownPercent) => set({ maxDrawdownPercent })}
          words={(n) =>
            NUMBER.test(d.budget) ? `of what's put up · ends at $${+((Number(d.budget) * (100 - n)) / 100).toFixed(2)}` : "of what's put up"
          }
        />
        <RiskMeter d={d} set={set} />
      </Section>

      <Section title="Roles" form aside={members.length}>
        <ul className="-mx-2 flex flex-col divide-y divide-border/60">
          {members.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 px-2 py-4">
              <span className="flex items-center gap-2">
                <AgentAvatar name={a.name} avatar={a.avatar} className="size-6" />
                <span className="t-label text-g-1">{displayName(a.name)}</span>
              </span>
              <Choice
                label={`${displayName(a.name)}'s role`}
                hint={<Hint text="Scout: finds the markets worth trading and adds or drops them. Analyst: finds setups and sets price watches. Risk: reviews every trade before it opens, and guards the open ones. Trader: proposes trades and manages them. Sits out: not in the session. It needs a trader." />}
                value={roleOf(a)}
                onChange={(role) => {
                  const before = roleOf(a)
                  const brief = briefOf(a)
                  // A new role brings its own words, unless the user wrote theirs.
                  const untouched = !brief || (before && before !== "none" && brief === ROLE_BRIEFS[before])
                  set({
                    roles: { ...d.roles, [a.id]: role },
                    ...(untouched && { briefs: { ...d.briefs, [a.id]: role === "none" ? "" : ROLE_BRIEFS[role] } }),
                  })
                }}
                options={[
                  { value: "scout", label: "Scout" },
                  { value: "analyst", label: "Analyst" },
                  { value: "risk", label: "Risk" },
                  { value: "trader", label: "Trader" },
                  { value: "none", label: "Sits out" },
                ]}
              />
              {roleOf(a) && roleOf(a) !== "none" && (
                <div className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-1 t-caption text-g-4">
                    <label htmlFor={`brief-${a.id}`}>What {displayName(a.name)} does</label>
                    <Hint text="This agent's job, in your words: it's told to the agent, and to its teammates so they know what to hand it. Change it to steer how it works." />
                  </span>
                  <Textarea
                    id={`brief-${a.id}`}
                    rows={3}
                    maxLength={600}
                    value={briefOf(a)}
                    onChange={(e) => set({ briefs: { ...d.briefs, [a.id]: e.target.value } })}
                    className="min-h-0 resize-y t-side"
                  />
                </div>
              )}
            </li>
          ))}
          <li className="px-2 py-3">
            <Link
              href={hireHref(pathname, teamChatId)}
              onClick={() =>
                // Every seat as it stands, so the one hired is the only one still to place.
                keepDraft(teamChatId, {
                  draft: {
                    ...d,
                    roles: Object.fromEntries(
                      members.flatMap((a) => {
                        const role = roleOf(a)
                        return role ? [[a.id, role] as const] : []
                      }),
                    ),
                  },
                  editing: editing?.id,
                } satisfies KeptForm)
              }
              className="flex items-center gap-2.5 rounded-lg border border-dashed border-border px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-accent"
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--g-accent-soft) text-(--g-accent-text)">
                <PlusIcon className="size-3.5" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="t-label text-g-1">Hire an agent</span>
                <span className="t-meta text-g-3">They join this group, then back here to give them a role</span>
              </span>
            </Link>
          </li>
        </ul>
      </Section>

      <div ref={submitRow} className="flex scroll-mb-4 flex-col gap-2 border-t border-border py-4">
        <div className="flex flex-wrap gap-2">
          {editing ? (
            <Button type="submit" disabled={missing.length > 0 || update.isPending}>
              {update.isPending ? <Spinner data-icon="inline-start" /> : <SlidersHorizontalIcon data-icon="inline-start" />}
              Save changes
            </Button>
          ) : (
            <Button type="submit" disabled={missing.length > 0 || start.isPending}>
              {start.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
              {d.mode === "live" ? "Start live session" : d.mode === "paper" ? "Start paper session" : "Start session"}
            </Button>
          )}
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel}>
              Back
            </Button>
          )}
        </div>
        {missing.length > 0 && <span className="t-meta text-g-3">Still to fill in: {missing.join(", ")}</span>}
      </div>
    </form>
  )
}

/** "Start from": fills the form with one of the templates or the user's own strategies (from Playbooks). */
function StrategyPicker({
  strategies,
  value,
  onChange,
}: {
  strategies: TradingStrategy[] | undefined
  value: string | null
  onChange: (strategy: TradingStrategy) => void
}) {
  if (!strategies?.length) return null
  const ours = strategies.filter((s) => !s.own)
  const own = strategies.filter((s) => s.own)
  const picked = strategies.find((s) => s.id === value)
  const item = (s: TradingStrategy) => (
    <SelectItem key={s.id} value={s.id}>
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{s.name}</span>
        <span className="truncate t-meta text-g-3">{strategyLine(s)}</span>
      </span>
    </SelectItem>
  )
  return (
    <div className="flex flex-col gap-1.5 pb-6">
      <span className="flex items-center gap-1.5 t-caption font-medium text-g-1">
        <SparklesIcon className="size-3.5" aria-hidden />
        <span id="session-strategy">Start from a strategy</span>
        <Hint text="Fills in the form from a strategy in Playbooks: its money, length, markets, limits and what each role does. Change anything before you start." />
      </span>
      <Select
        items={strategies.map((s) => ({ value: s.id, label: s.name }))}
        value={value}
        onValueChange={(id) => {
          const strategy = strategies.find((s) => s.id === id)
          if (strategy) onChange(strategy)
        }}
      >
        <SelectTrigger
          // A button, not a field: the primary colour (the fields' sunk look in globals.css is overridden here).
          className="w-full border-transparent bg-primary! font-medium text-primary-foreground not-focus-visible:shadow-none! hover:bg-primary/90! focus-visible:bg-primary/90! data-placeholder:text-primary-foreground data-popup-open:bg-primary/90! [&_svg]:text-primary-foreground"
          aria-labelledby="session-strategy"
        >
          <SelectValue placeholder="Choose a strategy template" />
        </SelectTrigger>
        <SelectContent>
          {own.length > 0 && (
            <SelectGroup>
              <SelectLabel>Yours</SelectLabel>
              {own.map(item)}
            </SelectGroup>
          )}
          <SelectGroup>
            <SelectLabel>Templates</SelectLabel>
            {ours.map(item)}
          </SelectGroup>
        </SelectContent>
      </Select>
      {picked?.summary && <p className="t-meta text-g-3">{picked.summary}</p>}
    </div>
  )
}

/** A number with what it's in beside it. */
function Amount({
  label,
  value,
  onChange,
  prefix,
  suffix,
  hint,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  prefix?: string
  suffix?: string
  /** What the setting does, on hover. */
  hint?: string
}) {
  const id = React.useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-center gap-1 t-caption text-g-4">
        <label htmlFor={id}>{label}</label>
        {hint && <Hint text={hint} />}
      </span>
      <InputGroup>
        {prefix && (
          <InputGroupAddon>
            <InputGroupText>{prefix}</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
        />
        {suffix && (
          <InputGroupAddon align="inline-end">
            <InputGroupText className="truncate">{suffix}</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  )
}

/** What a setting does: an "i" that explains on hover (or focus). */
function Hint({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={text}
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden hover:text-g-2 focus-visible:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        }
      >
        <InfoIcon aria-hidden="true" className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{text}</TooltipContent>
    </Tooltip>
  )
}

/**
 * A part of the panel: a flat heading (title, a count or summary on the
 * right, a chevron) that folds what's under it, a hairline below.
 */
function Section({
  title,
  aside,
  defaultOpen = true,
  form = false,
  children,
}: {
  title: string
  aside?: React.ReactNode
  defaultOpen?: boolean
  /** Holds form fields: more room between them. */
  form?: boolean
  children: React.ReactNode
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="flex flex-col border-t border-border first:border-t-0">
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 py-3 text-left t-caption text-g-4 outline-none transition-colors hover:text-g-1 focus-visible:text-g-1 focus-visible:underline">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform duration-200 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
        <span>{title}</span>
        {aside != null && <span className="ml-auto truncate pl-2 tabular-nums">{aside}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-300 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <div className={cn("flex flex-col pb-4", form ? "gap-8 pt-1 pb-8" : "gap-3")}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** A share in %, on a slider (any whole %) with a few presets: unset until the user picks (rules have no defaults). */
/**
 * The risk meter: one slider, 0 (careful) to 100 (aggressive). Moving it
 * fills in the limits below (each still the user's to change: then it
 * says "Custom"), and the session enforces the level in code: what a
 * trade may lose at its stop, how wild a market it may enter, and (when
 * careful) only with the trend.
 */
function RiskMeter({ d, set }: { d: Draft; set: (patch: Partial<Draft>) => void }) {
  const on = d.riskLevel !== ""
  const level = on ? Number(d.riskLevel) : 50
  const preset = riskPreset(level)
  const custom =
    on &&
    (Object.keys(preset) as (keyof typeof preset)[]).some((k) => d[k] !== "" && Number(d[k]) !== preset[k])
  const guard = riskGuards(level)
  const pick = (n: number) => {
    const p = riskPreset(n)
    set({
      riskLevel: String(n),
      maxLeverage: String(p.maxLeverage),
      maxTradePercent: String(p.maxTradePercent),
      stopLossPercent: String(p.stopLossPercent),
      maxOpenPositions: String(p.maxOpenPositions),
      maxDrawdownPercent: String(p.maxDrawdownPercent),
    })
  }
  const lossUsd = NUMBER.test(d.budget) ? ` ($${+((Number(d.budget) * guard.maxLossPercent) / 100).toFixed(2)})` : ""
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-1 t-caption text-g-4">
          Risk
          <Hint text="How much risk the team may take. Moving it fills in the limits below, and the session holds the team to it in code: what one trade may lose at its stop, how wild a market it may enter, and when careful, only trades with the trend. Off: just the limits." />
        </span>
        {on ? (
          <span className="flex min-w-0 items-center gap-1.5 truncate t-meta text-g-3">
            <span className="t-body-strong text-g-1 tabular-nums">{level}%</span> {riskName(level)}
            {custom && <span className="rounded-full bg-foreground/[0.06] px-1.5 text-g-3">Custom limits</span>}
          </span>
        ) : (
          <span className="t-meta text-g-4">Off</span>
        )}
      </div>
      <Slider
        aria-label="Risk"
        min={0}
        max={100}
        step={5}
        value={[level]}
        onValueChange={(v) => pick(Array.isArray(v) ? v[0] : v)}
        className={cn(
          "[&_[data-slot=slider-range]]:bg-[linear-gradient(90deg,#34d399,#facc15,#f87171)]",
          !on && "[&_[data-slot=slider-range]]:opacity-0 [&_[data-slot=slider-thumb]]:opacity-50",
        )}
      />
      <div className="flex flex-wrap gap-1">
        {[
          { label: "Off", value: null },
          { label: "Careful", value: 20 },
          { label: "Balanced", value: 50 },
          { label: "Aggressive", value: 85 },
        ].map((p) => {
          const active = p.value === null ? !on : on && level === p.value
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => (p.value === null ? set({ riskLevel: "" }) : pick(p.value))}
              className={cn(
                "h-6 rounded-full px-2.5 t-meta outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                active ? "bg-primary text-primary-foreground" : "bg-foreground/[0.05] text-g-3 hover:text-g-1",
              )}
            >
              {p.label}
            </button>
          )
        })}
      </div>
      {on && (
        <ul className="flex flex-col gap-0.5 t-meta text-g-3">
          <li>
            A trade loses at most {guard.maxLossPercent}% of what&apos;s put up{lossUsd} at its stop.
          </li>
          <li>
            {guard.maxAtrPercent === null
              ? "Any market, however fast it moves."
              : `No markets swinging more than ${guard.maxAtrPercent}% an hour.`}
          </li>
          <li>{guard.withTrendOnly ? "Only trades with the trend." : "With the trend or against it."}</li>
        </ul>
      )}
    </div>
  )
}

function PercentSlider({
  label,
  hint,
  min,
  max,
  presets,
  value,
  onChange,
  words,
}: {
  label: string
  hint: string
  min: number
  max: number
  presets: number[]
  value: string
  onChange: (value: string) => void
  /** What the share means, beside it: e.g. "of margin". */
  words: (n: number) => string
}) {
  const set = value !== ""
  const n = set ? Number(value) : min
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-1 t-caption text-g-4">
          {label}
          <Hint text={`${hint} ${min} to ${max}%.`} />
        </span>
        {set ? (
          <span className="min-w-0 truncate text-right t-meta text-g-3">
            <span className="t-body-strong text-g-1 tabular-nums">{n}%</span> {words(n)}
          </span>
        ) : (
          <span className="t-meta text-g-4">Not set</span>
        )}
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={[n]}
        onValueChange={(v) => onChange(String(Array.isArray(v) ? v[0] : v))}
        className={cn(!set && "[&_[data-slot=slider-range]]:opacity-0 [&_[data-slot=slider-thumb]]:opacity-50")}
      />
      <div className="flex flex-wrap gap-1">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onChange(String(p))}
            className={cn(
              "h-6 rounded-full px-2.5 t-meta tabular-nums outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
              set && p === n ? "bg-primary text-primary-foreground" : "bg-foreground/[0.05] text-g-3 hover:text-g-1",
            )}
          >
            {p}%
          </button>
        ))}
      </div>
    </div>
  )
}

/** The markets as tags: type one and press Enter (or a comma) or pick a suggestion, × takes it off. Only Hyperliquid's own markets. */
function MarketTags({ id, value, onChange }: { id: string; value: string[]; onChange: (value: string[]) => void }) {
  const trpc = useTRPC()
  const all = useQuery({ ...trpc.hyperliquid.allMarkets.queryOptions(), staleTime: 60_000 })
  const [text, setText] = React.useState("")
  const [active, setActive] = React.useState(0)
  const known = all.data?.markets
  const query = text.trim().toLowerCase()
  const suggestions = React.useMemo(() => {
    if (!query || !known) return []
    const exact = (m: PerpMarket) => {
      const name = m.name.toLowerCase()
      return name === query || name.split(":")[1] === query
    }
    const matches = (m: PerpMarket) => {
      const name = m.name.toLowerCase()
      return (
        name.startsWith(query) ||
        !!name.split(":")[1]?.startsWith(query) ||
        !!m.keywords?.some((k) => k.toLowerCase().startsWith(query))
      )
    }
    return known
      .filter((m) => !value.includes(m.name) && matches(m))
      .sort((a, b) => Number(exact(b)) - Number(exact(a)) || (b.dayVolumeUsd ?? 0) - (a.dayVolumeUsd ?? 0))
      .slice(0, 6)
  }, [query, known, value])
  const full = value.length >= MAX_MARKETS

  const add = (name: string) => {
    if (!value.includes(name) && !full) onChange([...value, name])
    setText("")
    setActive(0)
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "Enter" || e.key === "," || (e.key === "Tab" && query)) && suggestions.length) {
      e.preventDefault()
      add(suggestions[Math.min(active, suggestions.length - 1)].name)
    } else if (e.key === "Enter" || e.key === ",") {
      e.preventDefault()
    } else if (e.key === "ArrowDown" && suggestions.length) {
      e.preventDefault()
      setActive((i) => (i + 1) % suggestions.length)
    } else if (e.key === "ArrowUp" && suggestions.length) {
      e.preventDefault()
      setActive((i) => (i - 1 + suggestions.length) % suggestions.length)
    } else if (e.key === "Backspace" && !text && value.length) {
      onChange(value.slice(0, -1))
    } else if (e.key === "Escape" && text) {
      e.preventDefault()
      setText("")
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <InputGroup className="h-auto min-h-8 flex-wrap gap-1 p-1">
        {value.map((m) => (
          <span key={m} className="flex h-6 items-center gap-0.5 rounded-md bg-foreground/[0.06] pr-0.5 pl-2 t-label text-g-1">
            {m}
            <button
              type="button"
              aria-label={`Remove ${m}`}
              onClick={() => onChange(value.filter((v) => v !== m))}
              className="inline-flex size-5 items-center justify-center rounded-sm text-g-4 outline-hidden hover:bg-foreground/[0.08] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </span>
        ))}
        <InputGroupInput
          id={id}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls={`${id}-options`}
          aria-autocomplete="list"
          autoComplete="off"
          disabled={full}
          placeholder={full ? `${MAX_MARKETS} at most` : value.length ? "Add another" : "e.g. BTC, ETH, SOL"}
          value={text}
          onChange={(e) => {
            setText(e.target.value.replace(/,/g, ""))
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          className="h-6 min-w-24 px-1.5"
        />
      </InputGroup>
      {suggestions.length > 0 && (
        <ul id={`${id}-options`} role="listbox" aria-label="Markets" className="flex flex-col border-b border-border/60 pb-1">
          {suggestions.map((m, i) => (
            <li key={m.name} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(m.name)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left t-label text-g-2 outline-hidden hover:bg-foreground/[0.05]",
                  i === active && "bg-foreground/[0.06] text-g-1",
                )}
              >
                <span className="truncate">{m.name}</span>
                <span className="shrink-0 t-meta text-g-4 tabular-nums">{price(m.midPx ?? m.markPx)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query && known && !suggestions.length && (
        <p className="t-meta text-g-3">No Hyperliquid market called &ldquo;{text.trim()}&rdquo;.</p>
      )}
    </div>
  )
}
