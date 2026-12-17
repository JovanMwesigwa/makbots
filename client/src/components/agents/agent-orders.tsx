"use client"

import Link from "next/link"
import { ArrowUpRightIcon, MessageSquareIcon, ReceiptTextIcon, XIcon } from "lucide-react"

import { useAgent } from "@/components/agents/use-workspace"
import { TokenLogo } from "@/components/apps/crypto-logos"
import { CancelOrderButton, ORDER_STATUS, fromNow, on, useOrders } from "@/components/apps/orders-center"
import { FinishedGroup } from "@/components/apps/finished-group"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { displayName } from "@/lib/agents"
import type { TradeOrder } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useSessionStore, type SplitPane } from "@/stores/session-store"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"

/** How many closed orders the panel shows; the rest are under Apps → CoW Protocol. */
const HISTORY = 10

/**
 * An agent's orders beside its chat: the ones still waiting to fill, which
 * the user can cancel, then what recently filled, expired or was cancelled.
 * Opening one shows the chat it was placed from, where its notices go.
 * Every order is under Apps → CoW Protocol too.
 */
export function AgentOrders({ agentId, pane, onClose }: { agentId: string; pane: SplitPane; onClose?: () => void }) {
  const { agent, workspace } = useAgent(agentId)
  const organisationId = workspace.organisation.id
  const list = useOrders(organisationId)
  const mine = (list.data ?? []).filter((o) => o.agent?.id === agentId)
  const open = mine.filter((o) => o.status === "open")
  const closed = mine.filter((o) => o.status !== "open")
  const name = displayName(agent.name)
  const title = `${name}'s orders`

  return (
    <section aria-label={title} className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <ReceiptTextIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="truncate t-body-strong text-g-1">{title}</h2>
        {open.length > 0 && <span className="t-meta text-g-4 tabular-nums">{open.length} open</span>}
        {onClose && (
          <button type="button" aria-label={`Hide ${title.toLowerCase()}`} className={cn(ICON, "ml-auto")} onClick={onClose}>
            <XIcon className="size-4" />
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
        {list.isPending ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-20 rounded-lg" />
            ))}
          </div>
        ) : list.isError ? (
          <p className="p-4 t-side text-g-3">Orders couldn&apos;t be loaded. Try again in a moment.</p>
        ) : mine.length === 0 ? (
          <p className="p-4 t-side text-g-3">
            {name} hasn&apos;t placed any orders. Ask it for one, e.g. &ldquo;sell 0.5 WETH on Base when it reaches 4,000
            USDC&rdquo;. You approve each order first, and {name} tells you here when it fills.
          </p>
        ) : (
          <>
            <Group label="Waiting to fill" count={open.length}>
              {open.length === 0 ? (
                <p className="px-4 pb-3 t-side text-g-3">Nothing open right now.</p>
              ) : (
                open.map((order) => <OrderItem key={order.id} order={order} pane={pane} organisationId={organisationId} />)
              )}
            </Group>
            {closed.length > 0 && (
              <FinishedGroup
                title={`Recent · ${closed.length}`}
                active={open.length}
                headerClassName="px-4 py-3 t-meta text-g-3"
              >
                <ul className="flex flex-col divide-y divide-border/60">
                  {closed.slice(0, HISTORY).map((order) => (
                    <OrderItem key={order.id} order={order} pane={pane} organisationId={organisationId} />
                  ))}
                </ul>
              </FinishedGroup>
            )}
          </>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2.5">
        <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/apps/cow" />}>
          <ReceiptTextIcon data-icon="inline-start" />
          All orders
        </Button>
      </footer>
    </section>
  )
}

function Group({ label, count, children }: { label: string; count: number; children: React.ReactNode }) {
  return (
    <div className="flex flex-col border-b border-border/60 last:border-b-0">
      <h3 className="flex items-baseline gap-1.5 px-4 pt-3.5 pb-1 t-meta text-g-3">
        {label}
        <span className="text-g-4 tabular-nums">{count}</span>
      </h3>
      <ul className="flex flex-col divide-y divide-border/60">{children}</ul>
    </div>
  )
}

/** One order: what it sells for at least what, its price and state, and what can be done with it. */
function OrderItem({ order, pane, organisationId }: { order: TradeOrder; pane: SplitPane; organisationId: string }) {
  const openConversation = useSessionStore((s) => s.openConversation)
  const status = ORDER_STATUS[order.status]
  const when =
    order.status === "open"
      ? `Expires ${fromNow(order.expiresAt)}`
      : order.closedAt
        ? `${status.label} ${on(order.closedAt)}`
        : status.label
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start gap-2.5">
        <TokenLogo symbol={order.buySymbol} family={order.chain} className="mt-0.5 size-7" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="t-label text-g-1">
            Sell {order.sell} for {order.status === "filled" ? order.bought : `at least ${order.atLeast}`}
          </span>
          <span className="t-meta text-g-3">
            {[order.kind === "limit" ? "Limit" : "Market", order.status === "filled" ? order.filledPrice : order.limitPrice, order.chainName]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="flex items-center gap-1.5 t-meta text-g-2">
            <span className={cn("size-1.5 rounded-full", status.dot)} aria-hidden="true" />
            {when}
          </span>
        </div>
      </div>
      <div className="-ml-2 flex flex-wrap gap-1 pl-9">
        {order.conversationId && (
          <Button size="sm" variant="ghost" onClick={() => openConversation(pane, order.conversationId!)}>
            <MessageSquareIcon data-icon="inline-start" />
            Open its chat
          </Button>
        )}
        <Button size="sm" variant="ghost" nativeButton={false} render={<a href={order.link} target="_blank" rel="noreferrer" />}>
          <ArrowUpRightIcon data-icon="inline-start" />
          {order.providerName}
        </Button>
        {order.status === "open" && <CancelOrderButton order={order} organisationId={organisationId} variant="ghost" />}
      </div>
    </li>
  )
}
