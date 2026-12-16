"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ActivityIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChartCandlestickIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  LayersIcon,
  NotebookPenIcon,
  ShieldAlertIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  ZapIcon,
} from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Slider } from "@/components/ui/slider"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type {
  Agent,
  PerpAccount,
  PerpExchange,
  PerpMarket,
  PerpOrder,
  PerpPosition,
  PerpsRules,
  PerpsStrategy,
} from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"
import {
  LeveragePicker,
  OrderTicket,
  PILL,
  TicketField,
  blankDraft,
  type TicketMarket,
} from "@/components/apps/perps-ticket"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox"

/** How often the account is read again while it's on screen. */
const REFRESH_MS = 15_000

const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
/** "$1,234.56", or "-$12.00". */
export const money = (n: number) => usdFormat.format(n)
/** A signed amount: "+$12.40", "-$3.10". */
const signed = (n: number) => `${n > 0 ? "+" : ""}${money(n)}`
/** A price with the digits it has: "$97,123", "$2,650.5", "$0.01234". */
export const price = (n: number) => `$${n.toLocaleString("en-US", { maximumSignificantDigits: 6 })}`
/** What the market is called, without its exchange: "GOLD" for "xyz:GOLD". */
const unitOf = (market: string) => market.replace(/^[^:]*:/, "")

/** The user's Hyperliquid account, read again every few seconds while shown. */
export function usePerpAccount() {
  const trpc = useTRPC()
  return useQuery({ ...trpc.hyperliquid.account.queryOptions(), refetchInterval: REFRESH_MS })
}

function useRefresh() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries(trpc.hyperliquid.account.queryFilter())
}

/** Profit green, loss red, nothing plain. */
const tone = (n: number) => (n > 0 ? "text-(--g-st-done-text)" : n < 0 ? "text-(--g-danger)" : "text-g-2")

/** The account at a glance: what it's worth, what's free, margin in use, and today's realised result. */
export function AccountSummary({ account, compact = false }: { account: PerpAccount; compact?: boolean }) {
  const unrealised = account.positions.reduce((t, p) => t + p.unrealizedPnl, 0)
  const tiles = [
    { label: "Account value", value: money(account.accountValue) },
    { label: "Free to trade", value: money(account.withdrawable) },
    { label: "Unrealised P&L", value: signed(unrealised), className: tone(unrealised) },
    { label: "Today (realised)", value: signed(account.todayPnlUsd), className: tone(account.todayPnlUsd) },
  ]
  return (
    <dl className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4")}>
      {tiles.map((t) => (
        <div key={t.label} className="flex flex-col gap-0.5 rounded-(--g-r-lg) bg-foreground/[0.03] px-3 py-2.5">
          <dt className="t-caption text-g-3">{t.label}</dt>
          <dd className={cn("t-body-strong tabular-nums", t.className ?? "text-g-1")}>{t.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Long or short, and its leverage: a small pill, green or red. */
export function SideBadge({ isLong, leverage, label }: { isLong: boolean; leverage?: number; label?: string }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[11.5px] font-medium tabular-nums",
        isLong ? "bg-(--g-st-done-soft) text-(--g-st-done-text)" : "bg-(--g-danger-soft) text-(--g-danger)",
      )}
    >
      {label ?? (isLong ? "Long" : "Short")}
      {leverage ? ` ${leverage}x` : ""}
    </span>
  )
}

/** The outlined pill buttons under a position (Set TP/SL, Close By). */
const PILL_BUTTON =
  "flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full t-label text-g-1 ring-1 ring-border outline-hidden transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50"

/** A label over a value, in a position's grid. */
function Stat({ label, value, end = false }: { label: string; value: React.ReactNode; end?: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", end && "items-end text-right")}>
      <dt className="truncate t-meta text-g-3">{label}</dt>
      <dd className="truncate t-body text-g-1 tabular-nums">{value}</dd>
    </div>
  )
}

/** One open position, as trading apps show it: P&L, size, entry, mark, value, its TP/SL, and Set TP/SL / Close By. */
function PositionRow({ position: p, compact }: { position: PerpPosition; compact: boolean }) {
  const [tpslOpen, setTpslOpen] = React.useState(false)
  const unit = unitOf(p.market)
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="t-title text-g-1">{p.market}</span>
            <SideBadge isLong={p.isLong} leverage={p.leverage} />
          </span>
          <span className="t-meta text-g-3">
            Hyperliquid perp · {p.marginMode}
            {p.liquidationPx ? ` · liq. ${price(p.liquidationPx)}` : ""}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="t-meta text-g-3">Unrealized P&amp;L</span>
          <span className={cn("text-[19px] leading-6 font-semibold tabular-nums", tone(p.unrealizedPnl))}>
            {signed(p.unrealizedPnl)}
          </span>
          <span className={cn("t-meta tabular-nums", tone(p.returnOnEquity))}>
            {p.returnOnEquity > 0 ? "+" : ""}
            {(p.returnOnEquity * 100).toFixed(2)}%
          </span>
        </div>
      </div>

      <dl className={cn("grid gap-x-3 gap-y-2", compact ? "grid-cols-2" : "grid-cols-4")}>
        <Stat label={`Size (${unit})`} value={p.size} />
        <Stat label="Entry price" value={price(p.entryPx).slice(1)} end={compact} />
        <Stat label="Mark price" value={price(p.markPx).slice(1)} />
        <Stat label="Value" value={money(p.valueUsd)} end />
      </dl>

      <button
        type="button"
        onClick={() => setTpslOpen(true)}
        className="flex h-10 items-center justify-between gap-3 rounded-full bg-foreground/[0.04] px-4 outline-hidden ring-1 ring-border/60 transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="t-meta text-g-3">TP/SL</span>
        <span className="flex items-center gap-1 t-label tabular-nums">
          <span className={p.takeProfit ? "text-(--g-st-done-text)" : "text-g-4"}>
            {p.takeProfit ? price(p.takeProfit).slice(1) : "--"}
          </span>
          <span className="text-g-4">/</span>
          <span className={p.stopLoss ? "text-(--g-danger)" : "text-g-4"}>
            {p.stopLoss ? price(p.stopLoss).slice(1) : "--"}
          </span>
          <ChevronRightIcon className="size-3.5 text-g-4" />
        </span>
      </button>

      <div className="flex gap-2.5">
        <TpslPopover position={p} open={tpslOpen} onOpenChange={setTpslOpen} />
        <CloseByPopover position={p} />
      </div>
    </li>
  )
}

/** A price field in a popover: what it comes to at that price, as you type. */
function TriggerField({
  id,
  label,
  value,
  onChange,
  result,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  result?: React.ReactNode
}) {
  const invalid = !!value.trim() && !(Number(value) > 0)
  return (
    <Field>
      <FieldLabel htmlFor={id} className="flex w-full items-baseline justify-between">
        {label}
        {result}
      </FieldLabel>
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>$</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          inputMode="decimal"
          placeholder="None"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
          aria-invalid={invalid}
          className="tabular-nums"
        />
      </InputGroup>
    </Field>
  )
}

/** Sets, moves or removes a position's take profit and stop loss, with what each would make or lose. */
function TpslPopover({
  position: p,
  open,
  onOpenChange,
}: {
  position: PerpPosition
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const id = React.useId()
  const [tp, setTp] = React.useState("")
  const [sl, setSl] = React.useState("")
  const save = useMutation(
    trpc.hyperliquid.setTpsl.mutationOptions({
      onSuccess: async (r) => {
        await refresh()
        onOpenChange(false)
        toast.add({ title: `${r.market}: take profit ${r.takeProfit}, stop loss ${r.stopLoss}`, type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't set it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const valid = (v: string) => !v.trim() || Number(v) > 0
  const at = (v: string) => {
    const n = Number(v)
    if (!(n > 0)) return undefined
    const pnl = (n - p.entryPx) * p.size * (p.isLong ? 1 : -1)
    return <span className={cn("t-meta tabular-nums", tone(pnl))}>≈ {signed(pnl)}</span>
  }
  // Empty where one was set: removed ("none").
  const value = (typed: string, had?: number) => (typed.trim() ? typed.trim() : had ? "none" : undefined)
  const takeProfit = value(tp, p.takeProfit)
  const stopLoss = value(sl, p.stopLoss)
  const ready = valid(tp) && valid(sl) && (takeProfit !== undefined || stopLoss !== undefined)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (next) {
          setTp(p.takeProfit ? String(p.takeProfit) : "")
          setSl(p.stopLoss ? String(p.stopLoss) : "")
        }
      }}
    >
      <PopoverTrigger render={<button type="button" className={PILL_BUTTON} />}>Set TP/SL</PopoverTrigger>
      <PopoverContent align="start" className="w-72 gap-3 p-3.5">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) save.mutate({ market: p.market, ...(takeProfit && { takeProfit }), ...(stopLoss && { stopLoss }) })
          }}
        >
          <div className="flex flex-col gap-0.5">
            <span className="t-label text-g-1">
              TP/SL · {p.market} {p.isLong ? "long" : "short"}
            </span>
            <span className="t-meta text-g-3 tabular-nums">
              Entry {price(p.entryPx)} · Mark {price(p.markPx)}
            </span>
          </div>
          <TriggerField id={`${id}-tp`} label="Take profit" value={tp} onChange={setTp} result={at(tp)} />
          <TriggerField id={`${id}-sl`} label="Stop loss" value={sl} onChange={setSl} result={at(sl)} />
          <p className="t-meta text-g-3">Each closes the whole position at market when the price gets there. Clear one to remove it.</p>
          <Button type="submit" disabled={!ready || save.isPending}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Confirm
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** Closes part or all of a position at market: how much, and roughly what it realises. */
function CloseByPopover({ position: p }: { position: PerpPosition }) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const [open, setOpen] = React.useState(false)
  const [percent, setPercent] = React.useState(100)
  const close = useMutation(
    trpc.hyperliquid.close.mutationOptions({
      onSuccess: async (r) => {
        await refresh()
        setOpen(false)
        toast.add({ title: `Closed ${r.closed}`, description: `At ${r.averagePrice}: ${r.result}`, type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't close it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const unit = unitOf(p.market)
  const size = (p.size * percent) / 100
  const pnl = (p.unrealizedPnl * percent) / 100
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setPercent(100)
      }}
    >
      <PopoverTrigger render={<button type="button" className={PILL_BUTTON} disabled={close.isPending} />}>
        {close.isPending && <Spinner />}
        Close By
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-3 p-3.5">
        <div className="flex items-baseline justify-between">
          <span className="t-label text-g-1">Close at market</span>
          <span className="t-body-strong text-g-1 tabular-nums">{percent}%</span>
        </div>
        <Slider
          aria-label="How much to close"
          min={1}
          max={100}
          step={1}
          value={[percent]}
          onValueChange={(v) => setPercent(Array.isArray(v) ? v[0] : v)}
        />
        <div className="flex gap-1">
          {[25, 50, 75, 100].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setPercent(n)}
              className={cn(
                "h-6 flex-1 rounded-full t-meta tabular-nums outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                n === percent ? "bg-primary text-primary-foreground" : "bg-foreground/[0.05] text-g-3 hover:text-g-1",
              )}
            >
              {n}%
            </button>
          ))}
        </div>
        <dl className="flex flex-col gap-1 rounded-(--g-r-lg) bg-foreground/[0.03] px-3 py-2">
          <div className="flex justify-between t-meta">
            <dt className="text-g-3">Closes</dt>
            <dd className="text-g-1 tabular-nums">
              {size.toLocaleString("en-US", { maximumFractionDigits: 6 })} {unit}
            </dd>
          </div>
          <div className="flex justify-between t-meta">
            <dt className="text-g-3">Est. result</dt>
            <dd className={cn("tabular-nums", tone(pnl))}>≈ {signed(pnl)}</dd>
          </div>
        </dl>
        {percent === 100 && (p.takeProfit || p.stopLoss) && (
          <p className="t-meta text-g-3">Its take profit and stop loss are cancelled with it.</p>
        )}
        <Button
          disabled={close.isPending}
          onClick={() => close.mutate({ market: p.market, percent })}
          className={cn(
            "text-(--g-on-trade)",
            p.isLong ? "bg-(--g-sell) hover:bg-(--g-sell-hover)" : "bg-(--g-buy) hover:bg-(--g-buy-hover)",
          )}
        >
          {close.isPending && <Spinner data-icon="inline-start" />}
          {percent === 100 ? "Close position" : `Close ${percent}%`}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

/** A waiting order: market and side, its kind, size and price, and cancelling it. */
function OrderRow({ order, compact }: { order: PerpOrder; compact: boolean }) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const cancel = useMutation(
    trpc.hyperliquid.cancel.mutationOptions({
      onSuccess: async () => {
        await refresh()
        toast.add({ title: "Order cancelled", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't cancel it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const buy = order.side === "buy"
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="t-title text-g-1">{order.market}</span>
            <SideBadge isLong={buy} label={buy ? "Buy" : "Sell"} />
          </span>
          <span className="t-meta text-g-3">
            {order.kind}
            {order.reduceOnly ? " · reduce only" : ""}
          </span>
        </div>
        <button
          type="button"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate({ market: order.market, orderId: order.orderId })}
          className={cn(PILL_BUTTON, "h-8 flex-none px-4")}
        >
          {cancel.isPending && <Spinner />}
          Cancel
        </button>
      </div>
      <dl className={cn("grid gap-x-3 gap-y-2", compact ? "grid-cols-2" : "grid-cols-4")}>
        <Stat label={`Size (${unitOf(order.market)})`} value={order.size} />
        <Stat label={order.triggerPx ? "Trigger price" : "Price"} value={price(order.triggerPx ?? order.price).slice(1)} end={compact} />
        <Stat label="Value" value={money(order.size * (order.triggerPx ?? order.price))} />
        <Stat label="Placed" value={new Date(order.placedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} end />
      </dl>
    </li>
  )
}

type Tab = "positions" | "orders"

/**
 * Positions and waiting orders in tabs, with Close All, a summary of the
 * open positions (long / short value, margin, unrealized P&L), and a row
 * for each.
 */
export function PositionsAndOrders({ account, compact = false }: { account: PerpAccount; compact?: boolean }) {
  const [tab, setTab] = React.useState<Tab>("positions")
  const longs = account.positions.filter((p) => p.isLong).reduce((t, p) => t + p.valueUsd, 0)
  const shorts = account.positions.filter((p) => !p.isLong).reduce((t, p) => t + p.valueUsd, 0)
  const unrealised = account.positions.reduce((t, p) => t + p.unrealizedPnl, 0)
  const tabs: { value: Tab; label: string; count: number }[] = [
    { value: "positions", label: "Positions", count: account.positions.length },
    { value: "orders", label: "Orders", count: account.orders.length },
  ]
  return (
    <div className="flex flex-col">
      <div className="flex items-end justify-between gap-3 border-b border-border/70">
        <div role="tablist" aria-label="Positions and orders" className="flex gap-5">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => setTab(t.value)}
              className={cn(
                "-mb-px border-b-2 pb-2.5 text-[15px] font-semibold outline-hidden transition-colors focus-visible:text-g-1",
                tab === t.value ? "border-g-1 text-g-1" : "border-transparent text-g-4 hover:text-g-2",
              )}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>
        {tab === "positions" && account.positions.length > 0 && (
          <span className="pb-2">
            <CloseAllButton count={account.positions.length} />
          </span>
        )}
      </div>

      {tab === "positions" && account.positions.length > 0 && (
        <dl className={cn("mt-3 grid gap-3 rounded-(--g-r-xl) bg-foreground/[0.04] px-4 py-3", compact ? "grid-cols-2" : "grid-cols-3")}>
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="truncate t-meta text-g-3">Long / Short</dt>
            <dd className="truncate t-body-strong tabular-nums">
              <span className="text-(--g-st-done-text)">{compactMoney(longs)}</span>
              <span className="text-g-4"> / </span>
              <span className="text-(--g-danger)">{compactMoney(shorts)}</span>
            </dd>
          </div>
          <div className={cn("flex min-w-0 flex-col gap-0.5", compact && "hidden")}>
            <dt className="truncate t-meta text-g-3">Margin used</dt>
            <dd className="truncate t-body-strong text-g-1 tabular-nums">{compactMoney(account.marginUsed)}</dd>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
            <dt className="truncate t-meta text-g-3">{compact ? "Unrealized" : "Total unrealized P&L"}</dt>
            <dd className={cn("truncate t-body-strong tabular-nums", tone(unrealised))}>{signed(unrealised)}</dd>
          </div>
        </dl>
      )}

      {(tab === "positions" ? account.positions : account.orders).length === 0 ? (
        <p className="py-8 text-center t-side text-g-3">
          {tab === "positions" ? "No open positions." : "No waiting orders."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {tab === "positions"
            ? account.positions.map((p) => <PositionRow key={p.market} position={p} compact={compact} />)
            : account.orders.map((o) => <OrderRow key={o.orderId} order={o} compact={compact} />)}
        </ul>
      )}
    </div>
  )
}

/** "$1,240" without cents once it's large: for the summary strip. */
const compactMoney = (n: number) =>
  Math.abs(n) >= 10_000 ? `$${Math.round(n).toLocaleString("en-US")}` : money(n)

/** Closes every position at market, after a confirmation. */
export function CloseAllButton({ count }: { count: number }) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const closeAll = useMutation(
    trpc.hyperliquid.closeAll.mutationOptions({
      onSuccess: async (r) => {
        await refresh()
        const failed = r.closed.filter((c) => c.error)
        toast.add(
          failed.length
            ? {
                title: `${failed.length} couldn't be closed`,
                description: failed.map((f) => `${f.market}: ${f.error}`).join(" "),
                type: "error",
              }
            : { title: "Every position closed", type: "success" },
        )
      },
      onError: (error) => toast.add({ title: "Couldn't close them", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <button
            type="button"
            disabled={!count || closeAll.isPending}
            className="flex items-center gap-1.5 rounded-full px-1 t-label text-g-1 outline-hidden hover:text-(--g-danger) focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50"
          />
        }
      >
        {closeAll.isPending && <Spinner />}
        Close All
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Close all {count} positions?</AlertDialogTitle>
          <AlertDialogDescription>
            Each one closes at the market price now, and its take profit and stop loss go with it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep them</AlertDialogCancel>
          <AlertDialogAction onClick={() => closeAll.mutate()}>Close all</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Opens a position by hand, on a trading ticket: any market, Buy or Sell, the user's own size, leverage and TP/SL. No agent's rules: it's the user's trade. */
export function NewPositionButton({ available, variant = "default" }: { available: number; variant?: "default" | "secondary" }) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const [open, setOpen] = React.useState(false)
  const [name, setName] = React.useState("BTC")
  const [draft, setDraft] = React.useState(blankDraft)
  const all = useQuery({ ...trpc.hyperliquid.allMarkets.queryOptions(), enabled: open })
  const markets = all.data?.markets ?? []
  const found = markets.find((m) => m.name === name)
  const market: TicketMarket | undefined = found && {
    name: found.name,
    price: found.midPx ?? found.markPx,
    szDecimals: found.szDecimals,
    maxLeverage: found.maxLeverage,
    isolatedOnly: found.isolatedOnly,
  }
  const place = useMutation(
    trpc.hyperliquid.open.mutationOptions({
      onSuccess: async (r) => {
        await refresh()
        setOpen(false)
        setDraft(blankDraft())
        toast.add(
          r.status === "opened"
            ? { title: `Opened ${r.position}`, description: `At ${r.averagePrice}, ${r.leverage}`, type: "success" }
            : { title: "Limit order placed", description: r.note, type: "success" },
        )
      },
      onError: (error) => toast.add({ title: "Couldn't open it", description: errorInfo(error).message, type: "error" }),
    }),
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant={variant} />}>
        <PlusIcon data-icon="inline-start" />
        New position
      </DialogTrigger>
      <DialogContent className="max-h-[min(92dvh,820px)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New position</DialogTitle>
          <DialogDescription>On Hyperliquid, from your account&apos;s USDC. Buy or Sell opens it at once.</DialogDescription>
        </DialogHeader>
        <MarketPicker
          value={name}
          data={all.data}
          loading={all.isPending}
          onChange={(v) => {
            setName(v)
            setDraft((d) => ({ ...d, leverage: 1, limitPrice: "", takeProfit: "", stopLoss: "" }))
          }}
        />
        {market ? (
          <OrderTicket
            market={market}
            draft={draft}
            onChange={setDraft}
            available={available}
            marginChoice
            busy={place.isPending}
            live={open}
            onSubmit={(order) =>
              place.mutate({
                market: market.name,
                side: order.side,
                size: order.size,
                leverage: order.leverage,
                marginMode: market.isolatedOnly ? "isolated" : draft.marginMode,
                ...(order.limitPrice !== undefined && { limitPrice: String(order.limitPrice) }),
                ...(order.takeProfit !== undefined && { takeProfit: String(order.takeProfit) }),
                ...(order.stopLoss !== undefined && { stopLoss: String(order.stopLoss) }),
              })
            }
          />
        ) : (
          <Skeleton className="h-96 w-full rounded-(--g-r-xl)" />
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The user's Hyperliquid account on its app page: what it's worth, its
 * positions and orders (closed or changed by hand here), and the rules
 * each agent trades by.
 */
export function PerpsCenter({ connected }: { connected: boolean }) {
  const account = usePerpAccount()
  const data = account.data?.account

  return (
    <>
      <section className="flex flex-col gap-3" aria-labelledby="perps-account">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 id="perps-account" className="t-label text-g-1">
              Your account
            </h2>
            <p className="t-side text-g-3">
              Your Privy wallet&apos;s Hyperliquid account. Agents post in their chat when a position closes or nears
              liquidation.
            </p>
          </div>
          {data && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="ghost"
                nativeButton={false}
                render={<a href={data.link} target="_blank" rel="noreferrer" />}
              >
                <ArrowUpRightIcon data-icon="inline-start" />
                Hyperliquid
              </Button>
              <NewPositionButton available={data.withdrawable} />
            </div>
          )}
        </div>
        {!connected ? null : account.isPending ? (
          <Skeleton className="h-40 w-full rounded-(--g-r-xl)" />
        ) : account.isError ? (
          <p className="t-side text-g-3">{errorInfo(account.error).message}</p>
        ) : !data ? null : data.accountValue === 0 && !data.positions.length ? (
          <Empty className="rounded-(--g-r-xl) border border-dashed border-border py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ActivityIcon />
              </EmptyMedia>
              <EmptyTitle>Nothing on Hyperliquid yet</EmptyTitle>
              <EmptyDescription>
                Deposit USDC from your Privy wallet on Base, or any network it holds USDC on, to start: ask an agent with access, e.g.
                &ldquo;deposit 50 USDC to Hyperliquid&rdquo;. You approve it first.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <AccountSummary account={data} />
            <PositionsAndOrders account={data} />
          </>
        )}
      </section>
      {connected && <StrategiesSection />}
      {connected && <PerpsRulesSection />}
    </>
  )
}

const STRATEGY_STATUS: Record<PerpsStrategy["status"], { label: string; tone: string }> = {
  active: { label: "Waiting", tone: "working" },
  firing: { label: "Firing", tone: "working" },
  open: { label: "Open", tone: "ready" },
  done: { label: "Done", tone: "done" },
  failed: { label: "Failed", tone: "needs" },
  cancelled: { label: "Cancelled", tone: "paused" },
  expired: { label: "Expired", tone: "paused" },
}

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

/** The strategies agents set up: waiting for their price, open, or finished; each one can be cancelled. */
function StrategiesSection() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agents } = useWorkspace()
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
  const strategies = list.data?.strategies ?? []
  if (!list.isPending && !strategies.length) return null

  return (
    <section className="flex flex-col gap-3" aria-labelledby="perps-strategies">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="perps-strategies" className="t-label text-g-1">
          Strategies
        </h2>
        <p className="t-side text-g-3">
          Set up by agents: each waits for its price, checked every 15 seconds, and opens within the rules in code.
          Paper ones place nothing.
        </p>
      </div>
      {list.isPending ? (
        <Skeleton className="h-20 w-full rounded-(--g-r-xl)" />
      ) : (
        <ul className="-mx-2 flex flex-col divide-y divide-border/60">
          {strategies.map((s) => {
            const agent = agents.find((a) => a.id === s.agentId)
            const outcome = strategyOutcome(s)
            const live = s.status === "active" || s.status === "open"
            return (
              <li key={s.id} className="flex items-center gap-3 px-2 py-3">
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
                    <span className="truncate t-label text-g-1">{s.market}</span>
                    {s.paper && (
                      <span className="shrink-0 rounded-full bg-foreground/[0.06] px-1.5 t-caption text-g-3">Paper</span>
                    )}
                    <StrategyStatus status={s.status} />
                  </span>
                  <span className="truncate t-meta text-g-2">{strategyLine(s)}</span>
                  <span className="truncate t-meta text-g-3">
                    {[agent ? displayName(agent.name) : null, outcome].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {live && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={cancel.isPending && cancel.variables?.id === s.id}
                    onClick={() => cancel.mutate({ id: s.id })}
                  >
                    {s.status === "open" && !s.paper ? "Stop trailing" : "Cancel"}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** Each agent with access, and the rules it trades by: all set here (or approved in a chat), none filled in. */
function PerpsRulesSection() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agents } = useWorkspace()
  const list = useQuery(trpc.hyperliquid.rules.queryOptions())
  const rows = (list.data ?? []).flatMap((row) => {
    const agent = agents.find((a) => a.id === row.agentId)
    return agent ? [{ agent, row }] : []
  })
  const withRules = rows.filter((r) => r.row.rules)
  const allPaused = withRules.length > 0 && withRules.every((r) => r.row.rules!.paused)
  const pause = useMutation(
    trpc.hyperliquid.pause.mutationOptions({
      onSuccess: async (r) => {
        await queryClient.invalidateQueries(trpc.hyperliquid.rules.queryFilter())
        toast.add({ title: r.paused ? "New positions paused" : "Agents may open positions again", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't change it", description: errorInfo(error).message, type: "error" }),
    }),
  )

  return (
    <section className="flex flex-col gap-3" aria-labelledby="perps-rules">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="perps-rules" className="t-label text-g-1">
            Trading rules
          </h2>
          <p className="t-side text-g-3">
            What each agent may do, checked in code before every new position. On autopilot it trades within them on its
            own; set it to ask first if you&apos;d rather approve each one. An agent without rules can&apos;t open any.
          </p>
        </div>
        {withRules.length > 0 && (
          <Button size="sm" variant="secondary" disabled={pause.isPending} onClick={() => pause.mutate({ paused: !allPaused })}>
            {pause.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : allPaused ? (
              <PlayIcon data-icon="inline-start" />
            ) : (
              <PauseIcon data-icon="inline-start" />
            )}
            {allPaused ? "Resume all" : "Pause all"}
          </Button>
        )}
      </div>
      {list.isPending ? (
        <Skeleton className="h-24 w-full rounded-(--g-r-xl)" />
      ) : rows.length === 0 ? (
        <p className="t-side text-g-3">Give an agent access below to set its rules.</p>
      ) : (
        <ul className="-mx-2 flex flex-col divide-y divide-border/60">
          {rows.map(({ agent, row }) => (
            <AgentRules key={agent.id} agent={agent} rules={row.rules} canTrade={row.canTrade} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** An agent's rules in one line, and its form to change them. */
function AgentRules({ agent, rules, canTrade }: { agent: Agent; rules: PerpsRules | null; canTrade: boolean }) {
  const [editing, setEditing] = React.useState(false)
  const name = displayName(agent.name)
  const summary = rules
    ? [
        rules.paused ? "Paused" : rules.autonomy === "ask" ? "Asks first" : "Autopilot",
        rules.markets.join(", "),
        rules.sides === "both" ? "long & short" : `${rules.sides} only`,
        `up to ${rules.maxLeverage}x`,
        `$${rules.maxPositionUsd} a position`,
        `$${rules.dailyLossUsd} daily loss`,
        rules.requireStopLoss ? "stop loss required" : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : canTrade
      ? "No rules yet: it can't open positions"
      : "Can see markets only"
  return (
    <li className="flex flex-col gap-3 px-2 py-3.5">
      <div className="flex items-center gap-3">
        <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-9" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate t-label text-g-1">{name}</span>
          <span className={cn("t-meta", rules ? (rules.paused ? "text-g-3" : "text-primary") : "text-g-3")}>{summary}</span>
        </span>
        {canTrade && (
          <Button size="sm" variant={rules ? "secondary" : "default"} onClick={() => setEditing((e) => !e)}>
            {editing ? "Done" : rules ? "Edit rules" : "Set rules"}
          </Button>
        )}
      </div>
      {editing && <RulesForm agentId={agent.id} rules={rules} onSaved={() => setEditing(false)} />}
    </li>
  )
}

const USD = /^\d+(\.\d{1,2})?$/
const WHOLE = /^\d+$/

/** Every rule, as typed: nothing is filled in for a new agent. */
export type RulesDraft = {
  markets: string[]
  sides: "" | PerpsRules["sides"]
  marginMode: "" | PerpsRules["marginMode"]
  maxLeverage: string
  maxPositionUsd: string
  maxTotalUsd: string
  maxOpenPositions: string
  dailyLossUsd: string
  /** Unset until the user chooses (an agent's proposal may leave it out). */
  requireStopLoss: boolean | null
  maxLossPerTradeUsd: string
  strategy: string
  paused: boolean
  autonomy: PerpsRules["autonomy"]
}

/** A draft from rules as far as they're known: saved ones, or what an agent proposed. */
export const rulesDraftOf = (r: Partial<PerpsRules> | null | undefined): RulesDraft => ({
  markets: r?.markets ?? [],
  sides: r?.sides ?? "",
  marginMode: r?.marginMode ?? "",
  maxLeverage: r?.maxLeverage ? String(r.maxLeverage) : "",
  maxPositionUsd: r?.maxPositionUsd ?? "",
  maxTotalUsd: r?.maxTotalUsd ?? "",
  maxOpenPositions: r?.maxOpenPositions ? String(r.maxOpenPositions) : "",
  dailyLossUsd: r?.dailyLossUsd ?? "",
  requireStopLoss: r?.requireStopLoss ?? null,
  maxLossPerTradeUsd: r?.maxLossPerTradeUsd ?? "",
  strategy: r?.strategy ?? "",
  paused: r?.paused ?? false,
  // Autopilot unless the user chose to be asked.
  autonomy: r?.autonomy ?? "autopilot",
})

/** The draft as rules to save, or what's still missing or wrong, in words. */
export function rulesFrom(d: RulesDraft): { rules: PerpsRules } | { missing: string[] } {
  const missing: string[] = []
  if (!d.markets.length) missing.push("markets")
  if (!d.sides) missing.push("sides")
  if (!d.marginMode) missing.push("margin")
  if (!WHOLE.test(d.maxLeverage) || Number(d.maxLeverage) < 1 || Number(d.maxLeverage) > 100) missing.push("leverage")
  if (!WHOLE.test(d.maxOpenPositions) || Number(d.maxOpenPositions) < 1 || Number(d.maxOpenPositions) > 50)
    missing.push("open positions")
  if (!USD.test(d.maxPositionUsd) || !(Number(d.maxPositionUsd) > 0)) missing.push("a position's worth")
  if (!USD.test(d.maxTotalUsd) || !(Number(d.maxTotalUsd) > 0)) missing.push("all positions' worth")
  else if (USD.test(d.maxPositionUsd) && Number(d.maxPositionUsd) > Number(d.maxTotalUsd))
    missing.push("a position worth no more than all of them")
  if (!USD.test(d.dailyLossUsd) || !(Number(d.dailyLossUsd) > 0)) missing.push("daily loss limit")
  if (d.requireStopLoss === null) missing.push("stop loss required or not")
  if (d.maxLossPerTradeUsd.trim() && !(USD.test(d.maxLossPerTradeUsd) && Number(d.maxLossPerTradeUsd) > 0))
    missing.push("most to lose a trade")
  if (missing.length || !d.sides || !d.marginMode || d.requireStopLoss === null) return { missing }
  return {
    rules: {
      markets: d.markets,
      sides: d.sides,
      marginMode: d.marginMode,
      maxLeverage: Number(d.maxLeverage),
      maxPositionUsd: d.maxPositionUsd,
      maxTotalUsd: d.maxTotalUsd,
      maxOpenPositions: Number(d.maxOpenPositions),
      dailyLossUsd: d.dailyLossUsd,
      requireStopLoss: d.requireStopLoss,
      maxLossPerTradeUsd: d.maxLossPerTradeUsd.trim() || null,
      strategy: d.strategy.trim() || null,
      paused: d.paused,
      autonomy: d.autonomy,
    },
  }
}

/** The form for an agent's rules on its app page: every field is the user's to fill; saving checks the markets exist. */
function RulesForm({ agentId, rules, onSaved }: { agentId: string; rules: PerpsRules | null; onSaved: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [d, setD] = React.useState<RulesDraft>(() => rulesDraftOf(rules))
  const invalidate = () => queryClient.invalidateQueries(trpc.hyperliquid.rules.queryFilter())
  const save = useMutation(
    trpc.hyperliquid.setRules.mutationOptions({
      onSuccess: async () => {
        await invalidate()
        toast.add({ title: "Rules saved", type: "success" })
        onSaved()
      },
      onError: (error) => toast.add({ title: "Couldn't save the rules", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const clear = useMutation(
    trpc.hyperliquid.clearRules.mutationOptions({
      onSuccess: async () => {
        await invalidate()
        toast.add({ title: "Rules removed: it can't open positions", type: "success" })
        onSaved()
      },
      onError: (error) => toast.add({ title: "Couldn't remove them", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const checked = rulesFrom(d)

  return (
    <form
      className="flex flex-col gap-4 rounded-(--g-r-xl) bg-foreground/[0.025] p-4 sm:ml-12"
      onSubmit={(e) => {
        e.preventDefault()
        if ("rules" in checked) save.mutate({ agentId, rules: checked.rules })
      }}
    >
      <RulesFields draft={d} onChange={setD} pausable={!!rules} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={"missing" in checked || save.isPending}>
          {save.isPending ? <Spinner data-icon="inline-start" /> : <ShieldCheckIcon data-icon="inline-start" />}
          Save rules
        </Button>
        {rules && (
          <Button type="button" variant="ghost" disabled={clear.isPending} onClick={() => clear.mutate({ agentId })}>
            Remove rules
          </Button>
        )}
        {"missing" in checked && <span className="t-meta text-g-3">Still to fill in: {checked.missing.join(", ")}</span>}
      </div>
    </form>
  )
}

/** Two or three choices side by side, the chosen one raised (none until the user picks). */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | ""
  options: { value: T; label: React.ReactNode; tone?: "long" | "short" }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="t-caption text-g-4">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-(--g-r-lg) bg-foreground/[0.05] p-0.5">
        {options.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o.value)}
              className={cn(
                "flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 truncate rounded-[calc(var(--g-r-lg)-2px)] px-2 t-label text-g-3 outline-hidden transition-[background-color,color,box-shadow] duration-150 hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50",
                on && "bg-background text-g-1 shadow-(--g-sh-seg-thumb) dark:bg-foreground/[0.12]",
                on && o.tone === "long" && "text-(--g-st-done-text)",
                on && o.tone === "short" && "text-(--g-danger)",
              )}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * One section of the rules: a framed panel with an icon, a title, a hint,
 * and whether it's filled in yet; its fields under a hairline.
 */
function RuleSection({
  icon: Icon,
  title,
  hint,
  done,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  hint?: string
  /** Filled in (a check), still to do (a dot), or optional (nothing). */
  done?: boolean
  children: React.ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-(--g-r-xl) bg-(--g-raised) shadow-(--g-sh-raised)">
      <header className="flex items-center gap-2.5 border-b border-border/60 bg-foreground/[0.02] px-3 py-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-(--g-r-ctl) bg-foreground/[0.06] text-g-2">
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <h3 className="t-label text-g-1">{title}</h3>
          {hint && <span className="truncate t-meta text-g-3">{hint}</span>}
        </span>
        {done === true ? (
          <CircleCheckIcon aria-label="Filled in" className="size-4.5 shrink-0 text-(--g-st-done)" />
        ) : done === false ? (
          <span className="shrink-0 rounded-full bg-(--g-st-needs-soft) px-2 py-0.5 t-caption text-(--g-st-needs-text)">
            To fill in
          </span>
        ) : (
          <span className="shrink-0 t-caption text-g-4">Optional</span>
        )}
      </header>
      <div className="flex flex-col gap-2.5 p-3">{children}</div>
    </section>
  )
}

/** A market in the picker: its name, exchange, price and 24h change. */
/**
 * Hyperliquid's markets by exchange: the main one (crypto) first, then the
 * builder-deployed ones (stocks, commodities, FX, pre-IPO companies…),
 * busiest first, each under its name.
 */
export function exchangeGroups(data?: { exchanges: PerpExchange[]; markets: PerpMarket[] }) {
  if (!data) return []
  const volume = (list: PerpMarket[]) => list.reduce((t, m) => t + (m.dayVolumeUsd ?? 0), 0)
  return data.exchanges
    .map((e) => {
      const markets = data.markets.filter((m) => m.dex === e.dex)
      const label = !e.dex ? "Crypto" : e.name.toLowerCase() === e.dex ? e.name : `${e.name} (${e.dex})`
      return { dex: e.dex, label, markets }
    })
    .filter((g) => g.markets.length)
    .sort((a, b) => (a.dex === "" ? -1 : b.dex === "" ? 1 : volume(b.markets) - volume(a.markets)))
}

/** The market as an item of a picker: its name, exchange, price and day's change. */
function itemOf(m: PerpMarket): MarketItem {
  const price = m.midPx ?? m.markPx
  return {
    value: m.name,
    label: unitOf(m.name),
    dex: m.dex,
    price,
    change: m.prevDayPx ? (price - m.prevDayPx) / m.prevDayPx : undefined,
  }
}

/** A picker's sections: each exchange's markets, busiest first. */
function marketGroups(data?: { exchanges: PerpExchange[]; markets: PerpMarket[] }) {
  return exchangeGroups(data).map((g) => ({
    value: g.dex || "main",
    label: g.label,
    items: [...g.markets].sort((a, b) => (b.dayVolumeUsd ?? 0) - (a.dayVolumeUsd ?? 0)).map(itemOf),
  }))
}
type MarketGroup = ReturnType<typeof marketGroups>[number]

/** The popup list of a market picker (its Combobox's items): sections by exchange, each market's price and day's change. */
function MarketOptions({
  loading,
  anchor,
}: {
  loading: boolean
  anchor?: React.ComponentProps<typeof ComboboxContent>["anchor"]
}) {
  return (
    <ComboboxContent anchor={anchor} className="rounded-(--g-r-pop) bg-(--g-pop) shadow-(--g-sh-pop) ring-0">
      <ComboboxEmpty>{loading ? "Loading markets…" : "No market matches."}</ComboboxEmpty>
      <ComboboxList className="max-h-[min(20rem,calc(var(--available-height)-1rem))] p-1.5">
        {(group: MarketGroup) => (
          <ComboboxGroup key={group.value} items={group.items}>
            <ComboboxLabel className="sticky top-0 z-10 bg-(--g-pop) px-2 pt-2 pb-1 t-caption text-g-3">
              {group.label}
            </ComboboxLabel>
            <ComboboxCollection>
              {(item: MarketItem) => (
                <ComboboxItem key={item.value} value={item} className="h-9 gap-3 rounded-(--g-r-ctl) px-2 pr-8">
                  <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                    <span className="truncate t-label text-g-1">{item.label}</span>
                    {item.dex && <span className="t-meta text-g-4">{item.dex}</span>}
                  </span>
                  {item.price !== undefined && <span className="t-meta text-g-2 tabular-nums">{price(item.price)}</span>}
                  {item.change !== undefined && (
                    <span className={cn("w-14 text-right t-meta tabular-nums", tone(item.change))}>
                      {item.change > 0 ? "+" : ""}
                      {(item.change * 100).toFixed(2)}%
                    </span>
                  )}
                </ComboboxItem>
              )}
            </ComboboxCollection>
          </ComboboxGroup>
        )}
      </ComboboxList>
    </ComboboxContent>
  )
}

/** One market to trade, searched by name across every exchange. */
function MarketPicker({
  value,
  onChange,
  data,
  loading,
}: {
  value: string
  onChange: (market: string) => void
  data?: { exchanges: PerpExchange[]; markets: PerpMarket[] }
  loading: boolean
}) {
  const groups = marketGroups(data)
  const selected = groups.flatMap((g) => g.items).find((i) => i.value === value) ?? null
  return (
    <Combobox
      items={groups}
      value={selected}
      onValueChange={(item: MarketItem | null) => item && onChange(item.value)}
      itemToStringLabel={(i: MarketItem) => i.value}
      isItemEqualToValue={(a: MarketItem, b: MarketItem) => a.value === b.value}
    >
      <ComboboxInput
        aria-label="Market"
        placeholder="Search markets: BTC, GOLD, ANT…"
        className="h-11 w-full rounded-(--g-r-lg) border-0 bg-foreground/[0.05] text-[15px] font-semibold shadow-none dark:bg-foreground/[0.05] [&_input]:text-[15px] [&_input]:font-semibold"
      />
      <MarketOptions loading={loading} />
    </Combobox>
  )
}

interface MarketItem {
  value: string
  label: string
  dex: string
  price?: number
  change?: number
}

/**
 * Picks the markets an agent may trade: chips in a filled box, and a
 * searchable list of Hyperliquid's markets (crypto, then commodities,
 * stocks and FX) with their prices, kept on screen.
 */
function MarketsPicker({ value, onChange }: { value: string[]; onChange: (markets: string[]) => void }) {
  const trpc = useTRPC()
  const anchor = useComboboxAnchor()
  const all = useQuery(trpc.hyperliquid.allMarkets.queryOptions())
  const groups = marketGroups(all.data)
  const items = groups.flatMap((g) => g.items)
  // What's chosen, as items (a market not listed yet keeps its name).
  const selected = value.map(
    (name) =>
      items.find((i) => i.value.toLowerCase() === name.toLowerCase()) ?? { value: name, label: unitOf(name), dex: "" },
  )
  const loading = all.isPending

  return (
    <Combobox
      multiple
      items={groups}
      value={selected}
      onValueChange={(items: MarketItem[]) => onChange(items.map((i) => i.value))}
      itemToStringLabel={(i: MarketItem) => i.value}
      isItemEqualToValue={(a: MarketItem, b: MarketItem) => a.value === b.value}
    >
      <ComboboxChips
        ref={anchor}
        className="min-h-11 gap-1.5 rounded-(--g-r-lg) border-0 bg-foreground/[0.05] px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/60 dark:bg-foreground/[0.05] has-data-[slot=combobox-chip]:px-1.5"
      >
        <ComboboxValue>
          {(items: MarketItem[]) =>
            items.map((i) => (
              <ComboboxChip
                key={i.value}
                aria-label={i.value}
                className="h-7 rounded-full bg-background pl-2.5 t-label text-g-1 shadow-(--g-sh-seg-thumb) dark:bg-foreground/[0.12]"
              >
                {i.label}
                {i.dex && <span className="t-meta text-g-4">{i.dex}</span>}
              </ComboboxChip>
            ))
          }
        </ComboboxValue>
        <ComboboxChipsInput
          placeholder={value.length ? "Add another…" : "Search markets: BTC, ETH, GOLD…"}
          className="h-7 min-w-36 bg-transparent px-1 text-[14px] font-medium text-g-1 placeholder:font-normal placeholder:text-g-4"
        />
      </ComboboxChips>
      <MarketOptions loading={loading} anchor={anchor} />
    </Combobox>
  )
}

/**
 * Every rule's field, laid out like the order ticket: markets (with
 * suggestions from Hyperliquid), sides, margin and leverage, position
 * limits, losses and stop losses, and the strategy. Nothing is chosen for
 * the user.
 */
export function RulesFields({
  draft: d,
  onChange,
  pausable = false,
  disabled = false,
}: {
  draft: RulesDraft
  onChange: (draft: RulesDraft) => void
  /** Saved rules can be paused; a new set can't. */
  pausable?: boolean
  disabled?: boolean
}) {
  const set = <K extends keyof RulesDraft>(key: K, value: RulesDraft[K]) => onChange({ ...d, [key]: value })
  const id = React.useId()
  const whole = (v: string) => !!v && !WHOLE.test(v)
  const amount = (v: string) => !!v && !USD.test(v)

  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
      <RuleSection
        icon={ChartCandlestickIcon}
        title="Markets"
        hint="What it may trade: crypto, or gold, stocks and FX on xyz"
        done={d.markets.length > 0}
      >
        <MarketsPicker value={d.markets} onChange={(markets) => set("markets", markets)} />
      </RuleSection>

      <RuleSection
        icon={LayersIcon}
        title="Positions"
        hint="Sides, margin, leverage and size"
        done={
          !!d.sides &&
          !!d.marginMode &&
          WHOLE.test(d.maxLeverage) &&
          USD.test(d.maxPositionUsd) &&
          USD.test(d.maxTotalUsd) &&
          WHOLE.test(d.maxOpenPositions)
        }
      >
        <Choice
          label="Sides"
          value={d.sides}
          onChange={(v) => set("sides", v)}
          options={[
            { value: "both", label: "Long & short" },
            {
              value: "long",
              tone: "long",
              label: (
                <>
                  <TrendingUpIcon className="size-3.5" /> Long only
                </>
              ),
            },
            {
              value: "short",
              tone: "short",
              label: (
                <>
                  <TrendingDownIcon className="size-3.5" /> Short only
                </>
              ),
            },
          ]}
        />
        <div className="grid grid-cols-2 gap-2">
          <Select
            items={[
              { value: "isolated", label: "Isolated" },
              { value: "cross", label: "Cross" },
            ]}
            value={d.marginMode || null}
            onValueChange={(v) => set("marginMode", v as RulesDraft["marginMode"])}
          >
            <SelectTrigger aria-label="Margin mode" className={cn(PILL, "w-full border-0 bg-foreground/[0.05]! shadow-none! hover:bg-foreground/[0.08]!")}>
              <span className="t-meta text-g-3">Margin</span>
              <SelectValue placeholder="Choose" className="justify-end text-right data-placeholder:text-g-4" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="isolated">Isolated: each position risks its own margin</SelectItem>
                <SelectItem value="cross">Cross: the whole account backs them</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <LeveragePicker
            label="Max leverage"
            value={WHOLE.test(d.maxLeverage) ? Number(d.maxLeverage) : 0}
            most={50}
            ruled={false}
            onChange={(v) => set("maxLeverage", String(v))}
            note="The most it may use. Higher leverage puts the liquidation price closer. Hyperliquid's own limit depends on the market."
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <TicketField
            id={`${id}-pos`}
            label="Per position"
            prefix="$"
            placeholder="0"
            value={d.maxPositionUsd}
            onChange={(v) => set("maxPositionUsd", v)}
            invalid={amount(d.maxPositionUsd)}
          />
          <TicketField
            id={`${id}-total`}
            label="All positions"
            prefix="$"
            placeholder="0"
            value={d.maxTotalUsd}
            onChange={(v) => set("maxTotalUsd", v)}
            invalid={amount(d.maxTotalUsd)}
          />
          <TicketField
            id={`${id}-open`}
            label="Open at once"
            placeholder="0"
            value={d.maxOpenPositions}
            onChange={(v) => set("maxOpenPositions", v.replace(/\D/g, ""))}
            invalid={whole(d.maxOpenPositions)}
          />
        </div>
        <p className="t-meta text-g-3">The most a position, and all of them together, may be worth; and how many may be open.</p>
      </RuleSection>

      <RuleSection
        icon={ShieldAlertIcon}
        title="Risk"
        hint="Loss limits and stop losses"
        done={USD.test(d.dailyLossUsd) && d.requireStopLoss !== null}
      >
        <div className="grid grid-cols-2 gap-2">
          <TicketField
            id={`${id}-day`}
            label="Daily loss limit"
            prefix="$"
            placeholder="0"
            value={d.dailyLossUsd}
            onChange={(v) => set("dailyLossUsd", v)}
            invalid={amount(d.dailyLossUsd)}
          />
          <TicketField
            id={`${id}-trade`}
            label="Max loss a trade (optional)"
            prefix="$"
            placeholder="No cap"
            value={d.maxLossPerTradeUsd}
            onChange={(v) => set("maxLossPerTradeUsd", v)}
            invalid={amount(d.maxLossPerTradeUsd)}
          />
        </div>
        <Choice
          label="Stop loss"
          value={d.requireStopLoss === null ? "" : d.requireStopLoss ? "yes" : "no"}
          onChange={(v) => set("requireStopLoss", v === "yes")}
          options={[
            { value: "yes", label: "Required on every position" },
            { value: "no", label: "Optional" },
          ]}
        />
        <p className="t-meta text-g-3">
          After the daily loss limit (UTC day), no new positions until tomorrow. A cap per trade needs a stop loss on
          each.
        </p>
      </RuleSection>

      <RuleSection icon={BotIcon} title="Autonomy" hint="Whether it acts on its own within these rules">
        <Choice
          label="New positions and strategies"
          value={d.autonomy}
          onChange={(v) => set("autonomy", v)}
          options={[
            { value: "autopilot", label: "Autopilot" },
            { value: "ask", label: "Ask me first" },
          ]}
        />
        <p className="t-meta text-g-3">
          {d.autonomy === "ask"
            ? "You approve every new position, and every strategy once before it starts."
            : "It opens positions and starts strategies on its own, only within these rules, and tells you in its chat. Closing and stops never wait."}
        </p>
      </RuleSection>

      <RuleSection icon={NotebookPenIcon} title="Strategy" hint="In your words, for the agent to follow">
        <label
          htmlFor={`${id}-strategy`}
          className="flex flex-col gap-0.5 rounded-(--g-r-lg) bg-foreground/[0.05] px-3 py-2 ring-1 ring-transparent transition-shadow focus-within:ring-ring/60"
        >
          <span className="t-caption text-g-4">How you want it to trade</span>
          <textarea
            id={`${id}-strategy`}
            rows={3}
            maxLength={2000}
            placeholder="e.g. Only trade breakouts on the 4h chart, take profit at 2R."
            value={d.strategy}
            onChange={(e) => set("strategy", e.target.value)}
            className="w-full resize-none bg-transparent text-[14px] text-g-1 outline-none placeholder:text-g-4"
          />
        </label>
      </RuleSection>

      {pausable && (
        <label className="flex w-fit items-center gap-2.5">
          <Checkbox checked={d.paused} onCheckedChange={(v) => set("paused", v === true)} />
          <span className="t-label text-g-1">Paused: no new positions</span>
        </label>
      )}
    </fieldset>
  )
}
