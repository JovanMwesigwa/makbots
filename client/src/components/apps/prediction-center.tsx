"use client"

import { useQuery } from "@tanstack/react-query"

import { PredictionPositionRow } from "@/components/agents/prediction-cards"
import { PolymarketAccountSection, PredictionRulesSection } from "@/components/apps/prediction-live"
import { Skeleton } from "@/components/ui/skeleton"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/** Signed: green gain, red loss. */
const signedMoney = (n: number) =>
  `${n > 0 ? "+" : ""}${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)}`

/** Polymarket's page: the user's live account and agents' betting rules, then every bet. */
export function PredictionCenter({ connected }: { connected: boolean }) {
  return (
    <>
      {connected && <PolymarketAccountSection />}
      {connected && <PredictionRulesSection />}
      <BetsCenter />
    </>
  )
}

/** Every agent's bets (Apps → Bets, and Polymarket's page). */
export function BetsCenter() {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="prediction-bets">
      <div className="flex flex-col gap-1">
        <h2 id="prediction-bets" className="t-label text-g-1">
          Bets
        </h2>
        <p className="t-side text-g-3">
          Practice bets fill at Polymarket&apos;s real order book with pretend dollars: no money moves. Live bets use the
          pUSD in your Polymarket account. Decided markets settle on their own, and the agent posts the result in its
          chat.
        </p>
      </div>
      <BetsList />
    </section>
  )
}

/**
 * Bets, open ones first with what they're worth now (each sold from here),
 * then the latest decided or sold with the total result. One agent's only,
 * if given (the panel beside its chat).
 */
export function BetsList({ agentId, empty }: { agentId?: string; empty?: React.ReactNode }) {
  const trpc = useTRPC()
  const positions = useQuery({ ...trpc.polymarket.positions.queryOptions(), refetchInterval: 30_000 })
  const mine = <T extends { agentId: string }>(list: T[] = []) => (agentId ? list.filter((p) => p.agentId === agentId) : list)
  const open = mine(positions.data?.open)
  const closed = mine(positions.data?.closed)
  const result = closed.reduce((sum, p) => sum + (p.pnlUsd ?? 0), 0)

  if (positions.isPending)
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-16 rounded-(--g-r-xl)" />
        <Skeleton className="h-16 rounded-(--g-r-xl)" />
      </div>
    )
  if (positions.isError) return <p className="t-side text-g-3">{errorInfo(positions.error).message}</p>
  if (open.length + closed.length === 0)
    return (
      <p className="rounded-(--g-r-xl) bg-foreground/[0.03] px-4 py-5 t-side text-g-3 ring-1 ring-border/50">
        {empty ??
          "No bets yet. Ask an agent for the odds (/odds sports, /odds crypto…), then tap an outcome on the card to bet on it."}
      </p>
    )
  return (
    <div className="flex flex-col gap-3">
      {open.length > 0 && (
        <div className="overflow-hidden rounded-(--g-r-xl) bg-background shadow-xs ring-1 ring-border/70">
          <div className="px-4 pt-3 text-[12px] text-g-3">Open · {open.length}</div>
          <ul className="divide-y divide-border/60">
            {open.map((p) => (
              <PredictionPositionRow key={p.id} position={p} />
            ))}
          </ul>
        </div>
      )}
      {closed.length > 0 && (
        <div className="overflow-hidden rounded-(--g-r-xl) bg-background shadow-xs ring-1 ring-border/70">
          <div className="flex justify-between px-4 pt-3 text-[12px] text-g-3 tabular-nums">
            <span>Closed · latest {closed.length}</span>
            <span>{signedMoney(Math.round(result * 100) / 100)}</span>
          </div>
          <ul className="divide-y divide-border/60">
            {closed.map((p) => (
              <PredictionPositionRow key={p.id} position={p} />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
