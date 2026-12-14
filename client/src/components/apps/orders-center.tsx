"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, MessageSquareIcon, ReceiptTextIcon, XIcon } from "lucide-react"

import { TokenLogo } from "@/components/apps/crypto-logos"
import { useWorkspace } from "@/components/agents/use-workspace"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { PaperTabs } from "@/components/ui/paper-tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { TradeOrder } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/** A row of a flat list, divided by a line. */
const ROW = "border-border/60 not-last:border-b"

export const ORDER_STATUS: Record<TradeOrder["status"], { label: string; dot: string }> = {
  open: { label: "Open", dot: "bg-primary" },
  filled: { label: "Filled", dot: "bg-emerald-500" },
  cancelled: { label: "Cancelled", dot: "bg-g-4" },
  expired: { label: "Expired", dot: "bg-g-4" },
}

type Tab = "open" | "history"

/** "in 6 days", "in 3 hours", "in 12 minutes". */
export function fromNow(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now()
  if (ms <= 0) return "any moment"
  const minutes = Math.round(ms / 60_000)
  const unit = (n: number, word: string) => `in ${n} ${word}${n === 1 ? "" : "s"}`
  if (minutes < 60) return unit(Math.max(1, minutes), "minute")
  const hours = Math.round(minutes / 60)
  if (hours < 48) return unit(hours, "hour")
  return unit(Math.round(hours / 24), "day")
}

/** "14 Dec, 18:30". */
export const on = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

/**
 * The user's orders that fill later (CoW Protocol market and limit
 * orders), placed by their agents: open ones, which they can cancel, and
 * what filled, expired or was cancelled. makbots checks open orders in the
 * background and the agent posts in its chat when one closes; this list
 * reads the latest every minute while any is open.
 */
export function OrdersCenter() {
  const { organisation } = useWorkspace()
  const organisationId = organisation.id
  const list = useOrders(organisationId)
  const orders = list.data ?? []
  const open = orders.filter((o) => o.status === "open")
  const closed = orders.filter((o) => o.status !== "open")
  const [tab, setTab] = React.useState<Tab | null>(null)
  // Open orders first; the history when there are none.
  const shownTab: Tab = tab ?? (open.length || !closed.length ? "open" : "history")
  const shown = shownTab === "open" ? open : closed

  return (
    <section className="flex flex-col gap-3" aria-labelledby="orders">
      <div className="flex flex-col gap-1">
        <h2 id="orders" className="flex items-baseline gap-2 t-label text-g-1">
          Your orders
          {open.length > 0 && <span className="t-meta text-g-3 tabular-nums">{open.length} open</span>}
        </h2>
        <p className="t-side text-g-3">
          Orders your agents placed. When one fills or expires, the agent tells you in the chat it was placed from.
        </p>
      </div>

      {list.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <Empty className="rounded-(--g-r-xl) border border-dashed border-border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ReceiptTextIcon />
            </EmptyMedia>
            <EmptyTitle>No orders yet</EmptyTitle>
            <EmptyDescription>
              Ask an agent with access, e.g. &ldquo;sell 0.5 WETH on Base when it reaches 4,000 USDC&rdquo;. You approve
              each order first.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <nav aria-label="Orders" className="flex min-w-0">
            <PaperTabs<Tab>
              label="Orders"
              tabs={[
                {
                  value: "open",
                  label: "Open",
                  trailing: <span className="t-meta text-g-3 tabular-nums">{open.length}</span>,
                },
                {
                  value: "history",
                  label: "History",
                  trailing: <span className="t-meta text-g-3 tabular-nums">{closed.length}</span>,
                },
              ]}
              value={shownTab}
              onValueChange={setTab}
            />
          </nav>
          {shown.length === 0 ? (
            <p className="px-0.5 py-6 text-center t-side text-g-3">
              {shownTab === "open" ? "No open orders." : "Nothing has filled, expired or been cancelled yet."}
            </p>
          ) : (
            <ul className="-mx-2 flex flex-col">
              {shown.map((order) => (
                <OrderRow key={order.id} order={order} organisationId={organisationId} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

/** One order: what it sells for at least what, its price, its state, and what can be done with it. */
function OrderRow({ order, organisationId }: { order: TradeOrder; organisationId: string }) {
  const status = ORDER_STATUS[order.status]
  const what = order.kind === "limit" ? "Limit" : "Market"
  const detail =
    order.status === "filled"
      ? [`Sold ${order.sold} for ${order.bought}`, order.filledPrice, order.closedAt && on(order.closedAt)]
      : order.status === "open"
        ? [what, order.limitPrice, `expires ${fromNow(order.expiresAt)}`]
        : [what, order.limitPrice, order.closedAt && on(order.closedAt)]

  return (
    <li className={ROW}>
      <div className="flex flex-col gap-3 rounded-lg px-2 py-3.5 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <TokenLogo symbol={order.buySymbol} family={order.chain} className="size-9" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate t-label text-g-1">
              Sell {order.sell} for {order.status === "filled" ? order.bought : `at least ${order.atLeast}`}
            </span>
            <span className="truncate t-meta text-g-3">
              {detail.filter(Boolean).join(" · ")} · {order.chainName}
              {order.agent && ` · ${displayName(order.agent.name)}`}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 t-meta text-g-2">
            <span className={cn("size-1.5 rounded-full", status.dot)} aria-hidden="true" />
            {status.label}
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 pl-12 sm:pl-0">
          {order.conversationId && order.agent && (
            <Button
              size="sm"
              variant="secondary"
              nativeButton={false}
              render={<Link href={`/agents/${order.agent.id}?c=${order.conversationId}`} />}
            >
              <MessageSquareIcon data-icon="inline-start" />
              Chat
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            nativeButton={false}
            render={<a href={order.link} target="_blank" rel="noreferrer" />}
          >
            <ArrowUpRightIcon data-icon="inline-start" />
            {order.providerName}
          </Button>
          {order.status === "open" && <CancelOrderButton order={order} organisationId={organisationId} />}
        </div>
      </div>
    </li>
  )
}

/** The user's orders in the organisation, read again every minute while any is open. */
export function useOrders(organisationId: string) {
  const trpc = useTRPC()
  return useQuery({
    ...trpc.orders.list.queryOptions({ organisationId }),
    refetchInterval: (query) => (query.state.data?.some((o) => o.status === "open") ? 60_000 : false),
  })
}

/** Cancel, after asking: signed by the wallet, no gas. If it filled meanwhile, the list shows that. */
export function CancelOrderButton({
  order,
  organisationId,
  variant = "secondary",
}: {
  order: TradeOrder
  organisationId: string
  variant?: "secondary" | "ghost"
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = trpc.orders.list.queryKey({ organisationId })
  const cancel = useMutation(
    trpc.orders.cancel.mutationOptions({
      onSuccess: (updated) => {
        queryClient.setQueryData(key, (old: TradeOrder[] | undefined) =>
          old?.map((o) => (o.id === updated.id ? updated : o)),
        )
        toast.add({ title: "Order cancelled", description: "Nothing was traded.", type: "success" })
      },
      onError: (error) => {
        // It may have filled meanwhile: show what it is now.
        void queryClient.invalidateQueries({ queryKey: key })
        toast.add({ title: "Couldn't cancel it", description: errorInfo(error).message, type: "error" })
      },
    }),
  )
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button size="sm" variant={variant} disabled={cancel.isPending} />}>
        {cancel.isPending ? <Spinner data-icon="inline-start" /> : <XIcon data-icon="inline-start" />}
        Cancel
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel this order?</AlertDialogTitle>
          <AlertDialogDescription>
            Sell {order.sell} for at least {order.atLeast} on {order.chainName}. Cancelling is signed by your wallet and
            costs no gas. If a solver is already filling it, it may still fill.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={() => cancel.mutate({ organisationId, id: order.id })}>Cancel order</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
