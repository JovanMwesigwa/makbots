"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import type { TradingSession } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** How often a running session is read again. */
const REFRESH_MS = 15_000

/**
 * The group chat's latest trading session (running or ended), read again
 * while it runs: one query for the chat, its panel and the sidebar.
 */
export function useTradingSession(teamChatId: string | null | undefined, enabled = true) {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  const query = useQuery({
    ...trpc.tradingSessions.current.queryOptions({ organisationId: organisation.id, teamChatId: teamChatId ?? "" }),
    enabled: enabled && !!teamChatId,
    refetchInterval: (q) => (q.state.data && q.state.data.status !== "ended" ? REFRESH_MS : false),
  })
  const session = query.data ?? null
  // Trading: running, or closing up (not while it waits for its USDC).
  return { session, running: session?.status === "running" || session?.status === "paused" || session?.status === "ending", query }
}

/** The time now, moved on every half minute (for "26m left"). */
export function useNow() {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  return now
}

/** "3h 20m", "12m", "<1m". */
export function span(ms: number) {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "<1m"
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`
}

/** What the team is waiting on, in a few words: "1 position open · 3 watches set · 24m left". */
export function workingWords(session: TradingSession, now: number) {
  const open = session.trades.filter((t) => t.status === "open").length
  const watching = session.watches.filter((w) => w.status === "watching").length
  const reviews = session.proposals.filter((p) => p.status === "pending").length
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [
    open > 0 && plural(open, "position open", "positions open"),
    reviews > 0 && plural(reviews, "trade in review", "trades in review"),
    watching > 0 && plural(watching, "watch set", "watches set"),
    `${span(new Date(session.endsAt).getTime() - now)} left`,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** A small dot that pulses, in the app's "working" blue: something is going on. */
export function WorkingDot({ className = "" }: { className?: string }) {
  return (
    <span aria-hidden className={`relative flex size-1.5 shrink-0 ${className}`}>
      <span className="absolute inline-flex size-full rounded-full bg-(--g-st-working) opacity-60 motion-safe:animate-ping" />
      <span className="relative inline-flex size-1.5 rounded-full bg-(--g-st-working)" />
    </span>
  )
}

/**
 * At the foot of the group chat while a session runs and no one is
 * answering: the team hasn't stopped, it's working in the background
 * (watching prices, holding positions) and will speak up when there's
 * something to say.
 */
export function SessionWorking({ session }: { session: TradingSession }) {
  const now = useNow()
  return (
    <div role="status" className="flex items-center gap-3 py-1">
      <span aria-hidden className="h-px flex-1 bg-border" />
      <span className="flex max-w-[80%] items-center gap-2 t-meta text-g-3">
        <WorkingDot />
        <span className="truncate">
          <span className="font-medium text-(--g-st-working-text)">Agents at work</span> in the background ·{" "}
          {workingWords(session, now)}
        </span>
      </span>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  )
}
