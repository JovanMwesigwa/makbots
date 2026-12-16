"use client"

import Link from "next/link"
import { ArrowUpRightIcon, TicketIcon, XIcon } from "lucide-react"

import { useAgent } from "@/components/agents/use-workspace"
import { BetsList } from "@/components/apps/prediction-center"
import { Button } from "@/components/ui/button"
import { displayName } from "@/lib/agents"
import { cn } from "@/lib/utils"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"

/**
 * An agent's bets beside its chat, paper and live: open ones with what
 * they're worth now (sold from here), then the decided and sold ones.
 * Every agent's are under Apps → Bets.
 */
export function AgentBets({ agentId, onClose }: { agentId: string; onClose?: () => void }) {
  const { agent } = useAgent(agentId)
  const name = displayName(agent.name)
  return (
    <section aria-label="Bets" className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <TicketIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="truncate t-body-strong text-g-1">Bets</h2>
        {onClose && (
          <button type="button" aria-label="Hide bets" className={cn(ICON, "ml-auto")} onClick={onClose}>
            <XIcon className="size-4" />
          </button>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        <BetsList
          agentId={agentId}
          empty={
            <>
              {name} has no bets yet. Ask for the odds (/odds sports, /odds crypto…) and tap an outcome on the card to
              bet on it.
            </>
          }
        />
        <Button size="sm" variant="ghost" className="self-start" nativeButton={false} render={<Link href="/apps/prediction_bets" />}>
          Every agent&apos;s bets
          <ArrowUpRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </section>
  )
}
