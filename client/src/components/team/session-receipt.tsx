"use client"

import * as React from "react"

import { money, signed } from "@/components/apps/perps"
import { displayName } from "@/lib/agents"
import type { SessionTrade, TradingSession } from "@/lib/api/types"
import { cn } from "@/lib/utils"

/** Profit green, loss red, nothing plain. */
const tone = (n: number) => (n > 0 ? "text-(--g-st-done-text)" : n < 0 ? "text-(--g-danger)" : "text-g-2")

const percentOf = (part: number, whole: number) =>
  whole ? `${part >= 0 ? "+" : ""}${((part / whole) * 100).toFixed(2)}%` : "0%"

const ENDED: Record<NonNullable<TradingSession["endReason"]>, string> = {
  time: "Time was up",
  drawdown: "Hit its loss limit",
  stopped: "Stopped by you",
  failed: "Ran into a problem",
  unfunded: "Never got its USDC",
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
})

/** "3h 20m", "12m", "<1m". */
function duration(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return "<1m"
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`
}

const unit = (market: string) => market.replace(/^[^:]*:/, "")
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A line of the receipt: what, then how much, its value right-aligned. */
function Line({
  label,
  value,
  className,
  strong = false,
}: {
  label: React.ReactNode
  value: React.ReactNode
  className?: string
  strong?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className={cn("min-w-0 truncate t-side", strong ? "font-medium text-g-1" : "text-g-3")}>{label}</dt>
      <dd className={cn("shrink-0 t-side tabular-nums", strong && "font-medium", className ?? "text-g-1")}>{value}</dd>
    </div>
  )
}

/** A dashed rule across the receipt. */
const Rule = () => <hr className="my-1.5 border-0 border-t border-dashed border-border" />

/** A small heading inside the receipt. */
const Heading = ({ children }: { children: React.ReactNode }) => (
  <h4 className="pt-3 pb-1 t-caption text-g-4">{children}</h4>
)

/** Each closed trade's result, grouped (by market, by agent): count and net. */
function groupBy(trades: SessionTrade[], key: (t: SessionTrade) => string | null) {
  const groups = new Map<string, { trades: number; net: number }>()
  for (const t of trades) {
    const k = key(t)
    if (!k) continue
    const g = groups.get(k) ?? { trades: 0, net: 0 }
    g.trades++
    g.net += t.pnlUsd ?? 0
    groups.set(k, g)
  }
  return [...groups.entries()].sort((a, b) => b[1].net - a[1].net)
}

/**
 * A finished session's result, as a receipt: what was put up, what was won
 * and lost (fees included), the net and the balance it ended with; then how
 * it went (time, wins, best and worst trade, the team's reviews), and the
 * result by market and by agent.
 */
export function SessionReceipt({ session }: { session: TradingSession }) {
  const { book } = session
  const closed = session.trades.filter((t) => t.status === "closed")
  const wins = closed.filter((t) => (t.pnlUsd ?? 0) > 0)
  const losses = closed.filter((t) => (t.pnlUsd ?? 0) <= 0)
  const won = wins.reduce((s, t) => s + (t.pnlUsd ?? 0), 0)
  const lost = losses.reduce((s, t) => s + (t.pnlUsd ?? 0), 0)
  const net = book.totalPnlUsd
  const sorted = [...closed].sort((a, b) => (b.pnlUsd ?? 0) - (a.pnlUsd ?? 0))
  const best = sorted[0]
  const worst = sorted.length > 1 ? sorted[sorted.length - 1] : undefined
  const reviews = session.proposals.filter((p) => p.status !== "pending")
  const approved = reviews.filter((p) => p.status === "approved").length
  const rejected = reviews.filter((p) => p.status === "rejected").length
  const watchesHit = session.watches.filter((w) => w.status === "triggered").length
  const endedAt = session.endedAt ?? session.endsAt
  const byMarket = groupBy(closed, (t) => unit(t.market))
  const byAgent = groupBy(closed, (t) => (t.agent ? displayName(t.agent.name) : null))
  const tradeWords = (t: SessionTrade) => `${t.side === "long" ? "Long" : "Short"} ${unit(t.market)} ${t.leverage}x`

  return (
    <section aria-label="Session result" className="flex flex-col border-b border-border py-4">
      <header className="flex flex-col items-center gap-1 pb-3 text-center">
        <span className="t-caption text-g-4">
          {session.mode === "paper" ? "Paper" : "Live"} session result
        </span>
        <span className={cn("t-title tabular-nums", tone(net))}>{signed(net)}</span>
        <span className={cn("t-label tabular-nums", tone(net))}>{percentOf(net, book.budgetUsd)}</span>
        <span className="t-meta text-g-3">
          {session.endReason ? ENDED[session.endReason] : "Ended"} · {dateFormat.format(new Date(endedAt))}
        </span>
      </header>

      <Rule />
      <dl className="flex flex-col">
        <Line label="Put up" value={money(book.budgetUsd)} />
        <Line
          label={`Won · ${plural(wins.length, "trade")}`}
          value={signed(won)}
          className={wins.length ? tone(won) : "text-g-3"}
        />
        <Line
          label={`Lost · ${plural(losses.length, "trade")}`}
          value={signed(lost)}
          className={losses.length ? tone(lost) : "text-g-3"}
        />
        <Line label="Fees paid (included above)" value={money(book.feesUsd)} className="text-g-3" />
      </dl>
      <Rule />
      <dl className="flex flex-col">
        <Line label="Net result" value={`${signed(net)} (${percentOf(net, book.budgetUsd)})`} className={tone(net)} strong />
        <Line label="Ended with" value={money(book.equityUsd)} strong />
      </dl>
      <Rule />

      <Heading>How it went</Heading>
      <dl className="flex flex-col">
        <Line
          label="Ran for"
          value={`${duration(new Date(endedAt).getTime() - new Date(session.startedAt).getTime())} · from ${dateFormat.format(new Date(session.startedAt))}`}
        />
        <Line
          label="Win rate"
          value={closed.length ? `${Math.round((wins.length / closed.length) * 100)}% · ${wins.length} of ${closed.length}` : "No trades"}
        />
        {best && (best.pnlUsd ?? 0) > 0 && (
          <Line label={`Best · ${tradeWords(best)}`} value={signed(best.pnlUsd ?? 0)} className={tone(best.pnlUsd ?? 0)} />
        )}
        {worst && (worst.pnlUsd ?? 0) < 0 && (
          <Line label={`Worst · ${tradeWords(worst)}`} value={signed(worst.pnlUsd ?? 0)} className={tone(worst.pnlUsd ?? 0)} />
        )}
        <Line label="Traded" value={money(book.volumeUsd)} />
        {reviews.length > 0 && (
          <Line
            label="Trades reviewed"
            value={`${approved} approved · ${rejected} rejected${reviews.length - approved - rejected ? ` · ${reviews.length - approved - rejected} lapsed` : ""}`}
          />
        )}
        {watchesHit > 0 && <Line label="Watches hit" value={watchesHit} />}
        <Line label="Team woken" value={plural(session.rounds, "time")} />
      </dl>

      {byMarket.length > 0 && (
        <>
          <Heading>By market</Heading>
          <dl className="flex flex-col">
            {byMarket.map(([market, g]) => (
              <Line key={market} label={`${market} · ${plural(g.trades, "trade")}`} value={signed(g.net)} className={tone(g.net)} />
            ))}
          </dl>
        </>
      )}

      {byAgent.length > 0 && (
        <>
          <Heading>By agent</Heading>
          <dl className="flex flex-col">
            {byAgent.map(([agent, g]) => (
              <Line key={agent} label={`${agent} · ${plural(g.trades, "trade")}`} value={signed(g.net)} className={tone(g.net)} />
            ))}
          </dl>
        </>
      )}
    </section>
  )
}
