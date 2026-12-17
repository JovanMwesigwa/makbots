"use client"

import Link from "next/link"
import { ArrowUpRightIcon, XIcon, ZapIcon } from "lucide-react"

import { useAgent } from "@/components/agents/use-workspace"
import { LIVE, StrategyRow, useStrategies } from "@/components/apps/strategies-center"
import { FinishedGroup } from "@/components/apps/finished-group"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { PerpsStrategy } from "@/lib/api/types"
import { cn } from "@/lib/utils"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"

/**
 * An agent's trading strategies beside its chat: running ones (waiting for
 * their price, or open and managed) first, then the finished ones; each
 * cancelled from here while it runs. Every agent's are under Apps → Strategies.
 */
export function AgentStrategies({ agentId, onClose }: { agentId: string; onClose?: () => void }) {
  const { agent } = useAgent(agentId)
  const { list, cancel } = useStrategies()
  const mine = (list.data?.strategies ?? []).filter((s) => s.agentId === agentId)
  const running = mine.filter((s) => LIVE.includes(s.status))
  const finished = mine.filter((s) => !LIVE.includes(s.status))
  const name = displayName(agent.name)

  const rows = (items: PerpsStrategy[]) => (
    <ul className="-mx-2 flex flex-col divide-y divide-border/60">
      {items.map((s) => (
        <StrategyRow
          key={s.id}
          strategy={s}
          onCancel={() => cancel.mutate({ id: s.id })}
          cancelling={cancel.isPending && cancel.variables?.id === s.id}
        />
      ))}
    </ul>
  )

  return (
    <section aria-label="Strategies" className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <ZapIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="truncate t-body-strong text-g-1">Strategies</h2>
        {running.length > 0 && <span className="t-meta text-g-4 tabular-nums">{running.length} running</span>}
        {onClose && (
          <button type="button" aria-label="Hide strategies" className={cn(ICON, "ml-auto")} onClick={onClose}>
            <XIcon className="size-4" />
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        {list.isPending ? (
          <>
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-16 rounded-lg" />
          </>
        ) : list.isError ? (
          <p className="t-side text-g-3">{errorInfo(list.error).message}</p>
        ) : !mine.length ? (
          <p className="t-side text-g-3">
            {name} has no strategies yet. Start one from an idea card (/ideas or /opportunities), or ask, e.g.
            &ldquo;/when BTC below 44000 long 100 3x sl 43300 paper&rdquo;.
          </p>
        ) : (
          <>
            {running.length > 0 && (
              <div className="flex flex-col gap-1">
                <h3 className="t-caption text-g-4">Running · {running.length}</h3>
                {rows(running)}
              </div>
            )}
            {finished.length > 0 && (
              <FinishedGroup
                title={`Finished · ${finished.length}`}
                active={running.length}
                headerClassName="rounded-md py-1 t-caption text-g-4"
              >
                <div className="flex flex-col gap-1 pt-1">{rows(finished)}</div>
              </FinishedGroup>
            )}
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          nativeButton={false}
          render={<Link href="/apps/trading_strategies" />}
        >
          Every agent&apos;s strategies
          <ArrowUpRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </section>
  )
}
