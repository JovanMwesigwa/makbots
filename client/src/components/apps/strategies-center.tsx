"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, ZapIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { AppMark } from "@/components/apps/apps-catalog"
import { REFRESH_MS, money, price, signed } from "@/components/apps/perps"
import { FinishedGroup } from "@/components/apps/finished-group"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { PaperTabs } from "@/components/ui/paper-tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { PerpsStrategy } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const STRATEGY_STATUS: Record<PerpsStrategy["status"], { label: string; tone: string }> = {
  active: { label: "Waiting", tone: "working" },
  firing: { label: "Firing", tone: "working" },
  open: { label: "Open", tone: "ready" },
  done: { label: "Done", tone: "done" },
  failed: { label: "Failed", tone: "needs" },
  cancelled: { label: "Cancelled", tone: "paused" },
  expired: { label: "Expired", tone: "paused" },
}

export const LIVE: PerpsStrategy["status"][] = ["active", "firing", "open"]
const ALL = "all"

/** A strategy's status as a pill. */
export function StrategyStatus({ status }: { status: PerpsStrategy["status"] }) {
  const s = STRATEGY_STATUS[status] ?? STRATEGY_STATUS.done
  return (
    <span
      className="inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full px-2 t-caption"
      style={{ background: `var(--g-st-${s.tone}-soft)`, color: `var(--g-st-${s.tone}-text)` }}
    >
      <span className="size-1.5 rounded-full" style={{ background: `var(--g-st-${s.tone})` }} />
      {s.label}
    </span>
  )
}

/** A strategy in one line: when it fires and what it opens. */
export function strategyLine(s: PerpsStrategy) {
  return [
    `${s.side === "long" ? "Long" : "Short"} ${money(s.sizeUsd)} at ${s.leverage}x when ${s.trigger === "above" ? "≥" : "≤"} ${price(s.triggerPrice)}`,
    s.stopLoss ? `stop ${price(s.stopLoss)}` : null,
    s.trailPercent ? `trailing ${s.trailPercent}%` : null,
    s.takeProfit ? `target ${price(s.takeProfit)}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** What happened to a strategy, once it has: the fill, the stop now, a paper result, or why it ended. */
function strategyOutcome(s: PerpsStrategy) {
  if (s.paper && s.pnlUsd !== null) return `${signed(s.pnlUsd)} on paper, before fees`
  if (s.status === "open" && s.entryPrice)
    return `Filled at ${price(s.entryPrice)}${s.currentStop ? ` · stop now ${price(s.currentStop)}` : ""}`
  if (s.status === "done" && s.entryPrice) return `Filled at ${price(s.entryPrice)}`
  if (s.status === "failed" && s.note) return s.note
  if (s.status === "active" && s.expiresAt)
    return `Until ${new Date(s.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
  return null
}

/** One strategy: market, paper or live, status, what it does, what came of it, and cancel while it's live. */
export function StrategyRow({
  strategy: s,
  agentName,
  onCancel,
  cancelling,
}: {
  strategy: PerpsStrategy
  agentName?: string
  onCancel: () => void
  cancelling: boolean
}) {
  const outcome = strategyOutcome(s)
  const live = s.status === "active" || s.status === "open"
  return (
    <li className="flex items-center gap-3 px-2 py-3">
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-(--g-r-ctl) bg-foreground/[0.05]",
          s.side === "long" ? "text-(--g-st-done-text)" : "text-(--g-danger)",
        )}
      >
        <ZapIcon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate t-name text-g-1">{s.market}</span>
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 t-caption",
              s.paper ? "bg-foreground/[0.06] text-g-3" : "bg-(--g-accent-soft) text-(--g-accent-text)",
            )}
          >
            {s.paper ? "Paper" : "Live"}
          </span>
          <StrategyStatus status={s.status} />
        </span>
        <span className="truncate t-caption text-g-3 tabular-nums">{strategyLine(s)}</span>
        <span className="truncate t-caption text-g-4">{[agentName, outcome].filter(Boolean).join(" · ")}</span>
      </span>
      {live && (
        <button
          type="button"
          disabled={cancelling}
          onClick={onCancel}
          className="flex h-6 shrink-0 items-center gap-1 rounded-(--g-r-ctl) border px-2.5 t-caption outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60 border-border text-g-2 hover:bg-foreground/[0.05] hover:text-g-1"
        >
          {s.status === "open" && !s.paper ? "Stop trailing" : "Cancel"}
        </button>
      )}
    </li>
  )
}

/**
 * Every trading strategy agents set up, in one place with the other
 * automations: live ones (waiting for their price, or open and managed)
 * first, then the finished ones. Each can be cancelled while it's live.
 */
/** The user's strategies, kept fresh, and cancelling one. */
export function useStrategies() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const list = useQuery({ ...trpc.hyperliquid.strategies.queryOptions(), refetchInterval: REFRESH_MS })
  const cancel = useMutation(
    trpc.hyperliquid.cancelStrategy.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.hyperliquid.strategies.queryFilter())
        toast.add({ title: "Strategy cancelled", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't cancel it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return { list, cancel }
}

export function StrategiesCenter() {
  const { agents } = useWorkspace()
  const [agentFilter, setAgentFilter] = React.useState<string | null>(null)
  const { list, cancel } = useStrategies()
  const strategies = list.data?.strategies ?? []
  const shown = agentFilter ? strategies.filter((s) => s.agentId === agentFilter) : strategies
  const live = shown.filter((s) => LIVE.includes(s.status))
  const finished = shown.filter((s) => !LIVE.includes(s.status))
  const managing = agents
    .map((agent) => ({ agent, count: strategies.filter((s) => s.agentId === agent.id).length }))
    .filter((a) => a.count > 0)
  const nameOf = (id: string) => {
    const agent = agents.find((a) => a.id === id)
    return agent ? displayName(agent.name) : undefined
  }
  const rows = (items: PerpsStrategy[]) => (
    <ul className="-mx-2 flex flex-col divide-y divide-border/60">
      {items.map((s) => (
        <StrategyRow
          key={s.id}
          strategy={s}
          agentName={nameOf(s.agentId)}
          onCancel={() => cancel.mutate({ id: s.id })}
          cancelling={cancel.isPending && cancel.variables?.id === s.id}
        />
      ))}
    </ul>
  )

  return (
    <section className="flex flex-col gap-3" aria-labelledby="strategies">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="strategies" className="flex items-baseline gap-2 t-label text-g-1">
            Your trading strategies
            {strategies.length > 0 && <span className="t-meta text-g-3 tabular-nums">{strategies.length}</span>}
          </h2>
          <p className="t-side text-g-3">
            Each waits for its price, checked every 15 seconds, then opens in code within the agent&apos;s trading
            rules. Paper ones place nothing.
          </p>
        </div>
        <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/apps/hyperliquid" />}>
          <AppMark appKey="hyperliquid" className="size-3.5" />
          Rules & positions
          <ArrowUpRightIcon data-icon="inline-end" />
        </Button>
      </div>

      {managing.length > 1 && (
        <nav aria-label="Agents" className="flex min-w-0">
          <PaperTabs
            label="Agents"
            tabs={[
              { value: ALL, label: "All agents" },
              ...managing.map(({ agent, count }) => ({
                value: agent.id,
                label: displayName(agent.name),
                leading: <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-5" />,
                trailing: <span className="t-meta text-g-3 tabular-nums">{count}</span>,
              })),
            ]}
            value={agentFilter ?? ALL}
            onValueChange={(value) => setAgentFilter(value === ALL ? null : value)}
          />
        </nav>
      )}

      {list.isPending ? (
        <Skeleton className="h-24 w-full rounded-(--g-r-xl)" />
      ) : list.isError ? (
        <p className="t-side text-g-3">{errorInfo(list.error).message}</p>
      ) : !strategies.length ? (
        <Empty className="rounded-(--g-r-xl) border border-dashed border-border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ZapIcon />
            </EmptyMedia>
            <EmptyTitle>No strategies yet</EmptyTitle>
            <EmptyDescription>
              Ask an agent with Hyperliquid access, e.g. &ldquo;/when BTC below 44000 long 100 3x sl 43300 tp 45500
              paper&rdquo;, or &ldquo;buy ETH if it breaks its recent high, on paper&rdquo;.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {live.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="t-caption text-g-4">Running · {live.length}</h3>
              {rows(live)}
            </div>
          )}
          {finished.length > 0 && (
            <FinishedGroup
              title={`Finished · ${finished.length}`}
              active={live.length}
              headerClassName="rounded-md py-1 t-caption text-g-4"
            >
              <div className="flex flex-col gap-1 pt-1">{rows(finished)}</div>
            </FinishedGroup>
          )}
        </>
      )}
    </section>
  )
}
