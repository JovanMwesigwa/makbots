"use client"

import * as React from "react"
import { ChevronRightIcon, FlameIcon, GaugeIcon, ScaleIcon, ShieldCheckIcon, ZapIcon } from "lucide-react"

import { strategyLine } from "@/components/team/trading-strategies"
import type { TradingStrategy } from "@/lib/api/types"

/**
 * The strategies an empty group chat offers, each a different way in: a
 * pairs trade, the high-risk one, a fast one, and the careful one. Any of
 * them missing (renamed), the first templates fill in.
 */
const PICKS = ["alts-vs-eth", "heart-burn", "hourly-rotation", "boomer"]
const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "alts-vs-eth": ScaleIcon,
  "heart-burn": FlameIcon,
  "hourly-rotation": ZapIcon,
  boomer: ShieldCheckIcon,
}

/**
 * Under an empty group chat's greeting: a few strategies to start from, as
 * an inbox. Picking one fills in the new-trade form beside the chat, to
 * look over, change and start.
 */
export function StrategyStarters({
  strategies,
  onPick,
}: {
  strategies: TradingStrategy[]
  onPick: (strategy: TradingStrategy) => void
}) {
  const templates = strategies.filter((s) => !s.own)
  const picked = PICKS.flatMap((key) => templates.filter((s) => s.id === key))
  const shown = [...picked, ...templates.filter((s) => !PICKS.includes(s.id))].slice(0, PICKS.length)
  if (!shown.length) return null

  return (
    <section aria-labelledby="starters" className="mt-4 flex w-full max-w-xl flex-col gap-2 text-left">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 id="starters" className="t-label text-g-1">
          Start a trade from a strategy
        </h2>
        <span className="t-meta text-g-3">Filled in beside the chat, to change before it starts</span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-(--g-r-xl) bg-(--g-glass-milk) shadow-(--g-sh-shell) ring-1 ring-border/50">
        {shown.map((strategy) => {
          const Icon = ICONS[strategy.id] ?? GaugeIcon
          return (
            <li key={strategy.id} className="not-last:border-b not-last:border-border/50">
              <button
                type="button"
                onClick={() => onPick(strategy)}
                className="group flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-secondary/60 focus-visible:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-(--g-r-lg) bg-primary/10 text-primary">
                  <Icon className="size-[18px]" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate t-body-strong text-g-1">{strategy.name}</span>
                    <span className="shrink-0 t-meta text-g-3">{strategy.style}</span>
                  </span>
                  <span className="line-clamp-1 t-side text-g-2">{strategy.summary}</span>
                  <span className="t-meta text-g-3">{strategyLine(strategy)}</span>
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-g-4 transition-transform group-hover:translate-x-0.5 group-hover:text-g-2" />
              </button>
            </li>
          )
        })}
      </ul>
      <p className="px-1 t-meta text-g-3">
        Or type <span className="font-mono text-g-2">/strategies</span> for all {templates.length + strategies.filter((s) => s.own).length}.
      </p>
    </section>
  )
}
