"use client"

import { useQuery } from "@tanstack/react-query"

import { PredictionPositionRow } from "@/components/agents/prediction-cards"
import { LimitlessAccountSection } from "@/components/apps/limitless-live"
import { LIMITLESS_ON } from "@/lib/prediction-platforms"
import { PolymarketAccountSection, PredictionRulesSection } from "@/components/apps/prediction-live"
import { FinishedGroup } from "@/components/apps/finished-group"
import { Skeleton } from "@/components/ui/skeleton"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/** Signed: green gain, red loss. */
const signedMoney = (n: number) =>
  `${n > 0 ? "+" : ""}${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)}`

/** The prediction venues' apps (each with a page like this). */
export const PREDICTION_VENUES = new Set(LIMITLESS_ON ? ["polymarket", "limitless"] : ["polymarket"])

/**
 * A prediction venue's page: the user's account there for live bets and
 * agents' betting rules; then its bets.
 */
export function PredictionCenter({ venue, venueName, connected }: { venue: string; venueName: string; connected: boolean }) {
  return (
    <>
      {connected && venue === "polymarket" && <PolymarketAccountSection />}
      {connected && venue === "limitless" && <LimitlessAccountSection />}
      {connected && <PredictionRulesSection venue={venue} venueName={venueName} />}
      <BetsCenter venue={venue} />
    </>
  )
}

/** Every agent's bets (Apps → Bets), or one venue's (its page). */
export function BetsCenter({ venue }: { venue?: string }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="prediction-bets">
      <div className="flex flex-col gap-1">
        <h2 id="prediction-bets" className="t-label text-g-1">
          Bets
        </h2>
        <p className="t-side text-g-3">
          Practice bets fill at the venue&apos;s real order book with pretend dollars: no money moves. Live bets use your
          own account on the venue. Decided markets settle on their own, and the agent posts the result in its chat.
        </p>
      </div>
      <BetsList venue={venue} />
    </section>
  )
}

/**
 * Bets, open ones first with what they're worth now (each sold from here),
 * then the latest decided or sold with the total result. One agent's only,
 * if given (the panel beside its chat).
 */
export function BetsList({ agentId, venue, empty }: { agentId?: string; venue?: string; empty?: React.ReactNode }) {
  const trpc = useTRPC()
  const positions = useQuery({ ...trpc.predictions.positions.queryOptions(), refetchInterval: 30_000 })
  const mine = <T extends { agentId: string; venue: string }>(list: T[] = []) =>
    list.filter((p) => (!agentId || p.agentId === agentId) && (!venue || p.venue === venue))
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
        <FinishedGroup
          title={`Closed · latest ${closed.length}`}
          aside={signedMoney(Math.round(result * 100) / 100)}
          active={open.length}
          className="overflow-hidden rounded-(--g-r-xl) bg-background shadow-xs ring-1 ring-border/70"
          headerClassName="px-4 py-3 text-[12px] text-g-3"
        >
          <ul className="divide-y divide-border/60 border-t border-border/60">
            {closed.map((p) => (
              <PredictionPositionRow key={p.id} position={p} />
            ))}
          </ul>
        </FinishedGroup>
      )}
    </div>
  )
}
