"use client"

import Link from "next/link"
import { ActivityIcon, XIcon } from "lucide-react"

import { useAgent } from "@/components/agents/use-workspace"
import {
  AccountSummary,
  NewPositionButton,
  PositionsAndOrders,
  usePerpAccount,
} from "@/components/apps/perps"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { cn } from "@/lib/utils"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"

/**
 * The user's Hyperliquid positions beside an agent's chat: the account,
 * live P&L, and each position's TP/SL and close by hand. The same account
 * whichever agent's chat it's beside; the rules are under Apps → Hyperliquid.
 */
export function AgentPositions({ agentId, onClose }: { agentId: string; onClose?: () => void }) {
  const { agent } = useAgent(agentId)
  const account = usePerpAccount()
  const data = account.data?.account
  const name = displayName(agent.name)

  return (
    <section aria-label="Positions" className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <ActivityIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="truncate t-body-strong text-g-1">Positions</h2>
        {data && data.positions.length > 0 && (
          <span className="t-meta text-g-4 tabular-nums">{data.positions.length} open</span>
        )}
        {onClose && (
          <button type="button" aria-label="Hide positions" className={cn(ICON, "ml-auto")} onClick={onClose}>
            <XIcon className="size-4" />
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        {account.isPending ? (
          <>
            <Skeleton className="h-28 rounded-lg" />
            <Skeleton className="h-24 rounded-lg" />
          </>
        ) : account.isError ? (
          <p className="t-side text-g-3">{errorInfo(account.error).message}</p>
        ) : !data ? (
          <p className="t-side text-g-3">
            Positions live in your Privy wallet&apos;s Hyperliquid account. Set up the Privy wallet first.
          </p>
        ) : data.accountValue === 0 && !data.positions.length ? (
          <p className="t-side text-g-3">
            Nothing on Hyperliquid yet. Ask {name} to deposit USDC from your wallet (Base or any network it holds USDC on), then
            e.g. &ldquo;/long BTC 100 3x sl 90000&rdquo;. It trades only within the rules you set for it.
          </p>
        ) : (
          <>
            <AccountSummary account={data} compact />
            <PositionsAndOrders account={data} compact />
          </>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2.5">
        <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/apps/hyperliquid" />}>
          <ActivityIcon data-icon="inline-start" />
          Account and rules
        </Button>
        {data && (data.accountValue > 0 || data.positions.length > 0) && (
          <span className="ml-auto">
            <NewPositionButton available={data.withdrawable} />
          </span>
        )}
      </footer>
    </section>
  )
}
