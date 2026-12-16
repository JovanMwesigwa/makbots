"use client"

import { useQuery } from "@tanstack/react-query"

import { PredictionPositionRow } from "@/components/agents/prediction-cards"
import { Spinner } from "@/components/ui/spinner"
import { useTRPC } from "@/trpc/client"

/** Signed: green gain, red loss. */
const signedMoney = (n: number) =>
  `${n > 0 ? "+" : ""}${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)}`

/** The user's paper bets on Polymarket: open ones with their value now (sold from here), then the latest closed. */
export function PredictionCenter({ connected }: { connected: boolean }) {
  const trpc = useTRPC()
  const positions = useQuery({ ...trpc.polymarket.positions.queryOptions(), enabled: connected })
  const open = positions.data?.open ?? []
  const closed = positions.data?.closed ?? []
  const result = closed.reduce((sum, p) => sum + (p.pnlUsd ?? 0), 0)

  return (
    <section className="flex flex-col gap-3" aria-labelledby="paper-bets">
      <div className="flex flex-col gap-1">
        <h2 id="paper-bets" className="t-label text-g-1">
          Paper bets
        </h2>
        <p className="t-side text-g-3">
          Filled at Polymarket&apos;s real order book with pretend dollars: no money moves. Agents post in their chat when
          a market is decided.
        </p>
      </div>
      {!connected ? (
        <p className="t-side text-g-3">Connect your Privy wallet to keep paper bets.</p>
      ) : positions.isPending ? (
        <div className="flex h-16 items-center justify-center">
          <Spinner />
        </div>
      ) : open.length + closed.length === 0 ? (
        <p className="rounded-(--g-r-xl) bg-foreground/[0.03] px-4 py-5 t-side text-g-3 ring-1 ring-border/50">
          No paper bets yet. Ask an agent with Polymarket for the odds on something (/odds), then to put a few paper
          dollars on an outcome.
        </p>
      ) : (
        <>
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
        </>
      )}
    </section>
  )
}
