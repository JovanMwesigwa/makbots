"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeftRightIcon, ChevronDownIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Spinner } from "@/components/ui/spinner"
import type { PerpBook, PositionTicket } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

type Side = "long" | "short"

/** The order as typed on a ticket: text fields stay text until it's sent. */
export interface TicketDraft {
  /** The side it's meant for (the agent's proposal, or the last one tried). Buy or Sell sends it. */
  side: Side
  type: "market" | "limit"
  /** Typed in USD or in the market's units. */
  quantity: string
  unit: "usd" | "coin"
  leverage: number
  limitPrice: string
  /** TP/SL ticked: the prices below count. */
  tpsl: boolean
  takeProfit: string
  stopLoss: string
  marginMode: "cross" | "isolated"
}

/** The market the ticket trades, as numbers. */
export interface TicketMarket {
  name: string
  /** Its price (mid) when the ticket opened: the book's, once it loads, is used instead. */
  price: number
  szDecimals: number
  maxLeverage: number
  isolatedOnly?: boolean
}

export type TicketLimits = NonNullable<PositionTicket["limits"]>

/** What's sent: the size in the market's units, as the ticket shows it. */
export interface TicketOrder {
  side: Side
  size: string
  leverage: number
  limitPrice?: number
  takeProfit?: number
  stopLoss?: number
}

const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const money = (n: number) => usdFormat.format(n)
const priceText = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 6 })
const unitOf = (market: string) => market.replace(/^[^:]*:/, "")
const num = (text: string) => (text.trim() ? Number(text.trim()) : undefined)
const plain = (n?: number) => (n === undefined ? "" : String(n))
const tone = (side: Side) => (side === "long" ? "text-(--g-st-done-text)" : "text-(--g-danger)")

/** A ticket's draft from an order an agent proposed (sized in the market's units, as it would open). */
export function draftOf(ticket: PositionTicket): TicketDraft {
  const o = ticket.order
  const entry = o.limitPrice ?? ticket.price
  const step = 10 ** ticket.szDecimals
  return {
    side: o.side,
    type: o.limitPrice === undefined ? "market" : "limit",
    quantity: String(Math.floor((o.sizeUsd / entry) * step) / step),
    unit: "coin",
    leverage: o.leverage,
    limitPrice: plain(o.limitPrice),
    tpsl: o.takeProfit !== undefined || o.stopLoss !== undefined,
    takeProfit: plain(o.takeProfit),
    stopLoss: plain(o.stopLoss),
    marginMode: ticket.marginMode,
  }
}

/** A blank ticket: nothing sized, the least leverage, isolated margin (the user sets the rest). */
export const blankDraft = (): TicketDraft => ({
  side: "long",
  type: "market",
  quantity: "",
  unit: "usd",
  leverage: 1,
  limitPrice: "",
  tpsl: false,
  takeProfit: "",
  stopLoss: "",
  marginMode: "isolated",
})

/** What the order comes to on one side: Buy fills at the best ask, Sell at the best bid (or the limit price). */
function figures(d: TicketDraft, m: TicketMarket, side: Side, book?: PerpBook) {
  const isLong = side === "long"
  const touch = (isLong ? book?.asks[0]?.price : book?.bids[0]?.price) ?? m.price
  const entry = (d.type === "limit" ? num(d.limitPrice) : undefined) ?? touch
  const step = 10 ** m.szDecimals
  const q = Number(d.quantity) || 0
  const size = Math.floor((d.unit === "coin" ? q : q / entry) * step) / step
  const value = size * entry
  const margin = value / Math.max(d.leverage, 1)
  const maintenance = 1 / (2 * m.maxLeverage)
  const s = isLong ? 1 : -1
  const liquidation =
    d.marginMode === "isolated" && size > 0 ? entry - (s * (entry / d.leverage)) / (1 - maintenance * s) : undefined
  const tp = d.tpsl ? num(d.takeProfit) : undefined
  const sl = d.tpsl ? num(d.stopLoss) : undefined
  return {
    entry,
    size,
    value,
    margin,
    liquidation,
    tp,
    sl,
    gain: tp !== undefined ? Math.abs(tp - entry) * size : undefined,
    loss: sl !== undefined ? Math.abs(entry - sl) * size : undefined,
  }
}

/** What's wrong with the order on one side, in words: Hyperliquid's checks and the agent's rules (checked again when it opens). */
export function ticketProblems(
  d: TicketDraft,
  m: TicketMarket,
  side: Side,
  ctx: { available: number; minOrderUsd: number; limits?: TicketLimits; book?: PerpBook },
): string[] {
  const f = figures(d, m, side, ctx.book)
  const isLong = side === "long"
  const problems: string[] = []
  if (!(Number(d.quantity) > 0)) problems.push("Enter a quantity.")
  else if (f.value < ctx.minOrderUsd) problems.push(`Hyperliquid takes orders worth ${money(ctx.minOrderUsd)} or more.`)
  if (d.type === "limit" && !((num(d.limitPrice) ?? 0) > 0)) problems.push("Enter a limit price.")
  if (d.tpsl)
    for (const [text, what] of [
      [d.takeProfit, "take profit"],
      [d.stopLoss, "stop loss"],
    ] as const)
      if (text.trim() && !(Number(text) > 0)) problems.push(`The ${what} must be a price above 0.`)
  if (f.sl !== undefined && (isLong ? f.sl >= f.entry : f.sl <= f.entry))
    problems.push(`A ${side}'s stop loss goes ${isLong ? "below" : "above"} the entry (${priceText(f.entry)}).`)
  if (f.tp !== undefined && (isLong ? f.tp <= f.entry : f.tp >= f.entry))
    problems.push(`A ${side}'s take profit goes ${isLong ? "above" : "below"} the entry (${priceText(f.entry)}).`)
  if (f.margin > ctx.available)
    problems.push(`It needs about ${money(f.margin)} of margin; ${money(ctx.available)} is available. Deposit USDC first, or make it smaller.`)
  const l = ctx.limits
  if (l) {
    if (l.sides !== "both" && l.sides !== side) problems.push(`Your rules allow only ${l.sides} positions.`)
    if (d.leverage > l.maxLeverage) problems.push(`Your rules allow at most ${l.maxLeverage}x.`)
    if (l.heldUsd + f.value > l.maxPositionUsd) problems.push(`Your rules allow a position worth up to ${money(l.maxPositionUsd)}.`)
    if (f.sl === undefined && (l.requireStopLoss || l.maxLossPerTradeUsd)) problems.push("Your rules require a stop loss.")
    if (f.loss !== undefined && l.maxLossPerTradeUsd !== undefined && f.loss > l.maxLossPerTradeUsd)
      problems.push(`At its stop loss it would lose about ${money(f.loss)}, over your ${money(l.maxLossPerTradeUsd)} a trade.`)
  }
  return problems
}

/** The order to send for a side, sized as the ticket shows it. */
export function orderOf(d: TicketDraft, m: TicketMarket, side: Side, book?: PerpBook): TicketOrder {
  const f = figures(d, m, side, book)
  return {
    side,
    size: f.size.toFixed(m.szDecimals),
    leverage: d.leverage,
    ...(d.type === "limit" && num(d.limitPrice) !== undefined && { limitPrice: num(d.limitPrice) }),
    ...(f.tp !== undefined && { takeProfit: f.tp }),
    ...(f.sl !== undefined && { stopLoss: f.sl }),
  }
}

/** The market's book now, kept fresh while the ticket is open. */
export function useBook(market: string, enabled = true) {
  const trpc = useTRPC()
  return useQuery({
    ...trpc.hyperliquid.book.queryOptions({ market }),
    enabled,
    refetchInterval: enabled ? 3_000 : false,
  })
}

/** The market's hourly funding, from the market list. */
function useFunding(market: string, enabled: boolean) {
  const trpc = useTRPC()
  const dex = market.includes(":") ? market.split(":")[0] : ""
  const markets = useQuery({
    ...trpc.hyperliquid.markets.queryOptions({ dex }),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  })
  return markets.data?.find((m) => m.name === market)?.funding
}

/** A field in the ticket's style: a filled box, a small label over the value, an addon on the right. */
export function TicketField({
  id,
  label,
  value,
  onChange,
  addon,
  prefix,
  placeholder,
  disabled,
  invalid,
}: {
  id: string
  label: React.ReactNode
  value: string
  onChange: (v: string) => void
  addon?: React.ReactNode
  /** Before the value, e.g. "$". */
  prefix?: string
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-(--g-r-lg) bg-foreground/[0.05] px-3 py-1.5 ring-1 ring-transparent transition-shadow focus-within:ring-ring/60",
        invalid && "ring-(--g-danger)/60",
        disabled && "opacity-60",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate t-caption text-g-4">{label}</span>
        <span className="flex items-baseline gap-0.5">
          {prefix && (value || /^\d/.test(placeholder ?? "")) && (
            <span className="text-[15px] font-medium text-g-3">{prefix}</span>
          )}
          <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
          className="w-full min-w-0 bg-transparent text-[15px] font-medium text-g-1 tabular-nums outline-none placeholder:text-g-4"
          />
        </span>
      </span>
      {addon}
    </label>
  )
}

/** A pill that opens a popover: margin mode, leverage. */
export const PILL =
  "flex h-8 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-(--g-r-lg) bg-foreground/[0.05] px-3 t-label text-g-1 outline-hidden transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60"

export function LeveragePicker({
  value,
  most,
  ruled,
  onChange,
  disabled,
  label = "Leverage",
  note,
}: {
  /** Unset (0): nothing chosen yet. */
  value: number
  most: number
  ruled: boolean
  onChange: (v: number) => void
  disabled?: boolean
  label?: string
  note?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState(value)
  const presets = [1, 2, 3, 5, 10, 20, 25, 40, 50].filter((p) => p <= most)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setDraft(value || 1)
      }}
    >
      <PopoverTrigger render={<button type="button" className={PILL} disabled={disabled} aria-label={label} />}>
        <span className="t-meta text-g-3">{label}</span>
        <span className={cn("flex items-center gap-1 tabular-nums", !value && "text-g-4")}>
          {value ? `${value}x` : "Choose"} <ChevronDownIcon className="size-3.5 text-g-3" />
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-3 p-3">
        <div className="flex items-baseline justify-between">
          <span className="t-label text-g-1">{label}</span>
          <span className="t-body-strong text-g-1 tabular-nums">{draft}x</span>
        </div>
        <Slider
          aria-label="Leverage"
          min={1}
          max={most}
          step={1}
          value={[Math.min(draft, most)]}
          disabled={most === 1}
          onValueChange={(v) => setDraft(Array.isArray(v) ? v[0] : v)}
        />
        <div className="flex flex-wrap gap-1">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setDraft(p)}
              className={cn(
                "h-6 rounded-full px-2.5 t-meta tabular-nums outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                p === draft ? "bg-primary text-primary-foreground" : "bg-foreground/[0.05] text-g-3 hover:text-g-1",
              )}
            >
              {p}x
            </button>
          ))}
        </div>
        <p className="t-meta text-g-3">
          {note ?? `Up to ${most}x${ruled ? " (your rules)" : " on this market"}. Higher leverage puts the liquidation price closer.`}
        </p>
        <Button
          size="sm"
          onClick={() => {
            onChange(draft)
            setOpen(false)
          }}
        >
          Confirm
        </Button>
      </PopoverContent>
    </Popover>
  )
}

/** The order book beside the ticket: asks over bids, depth bars, the mid price and spread; a price sets the limit. */
function OrderBook({
  book,
  unit,
  funding,
  onPrice,
  className,
}: {
  book?: PerpBook
  unit: string
  funding?: number
  onPrice?: (price: number) => void
  className?: string
}) {
  const rows = 5
  const asks = (book?.asks ?? []).slice(0, rows)
  const bids = (book?.bids ?? []).slice(0, rows)
  const most = Math.max(...asks.map((l) => l.size), ...bids.map((l) => l.size), 0)
  const bestAsk = asks[0]?.price
  const bestBid = bids[0]?.price
  const mid = bestAsk !== undefined && bestBid !== undefined ? (bestAsk + bestBid) / 2 : undefined
  const spread = bestAsk !== undefined && bestBid !== undefined ? bestAsk - bestBid : undefined
  const sizeText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 })
  const level = ({ price, size }: { price: number; size: number }, side: "ask" | "bid") => (
    <button
      key={`${side}${price}`}
      type="button"
      disabled={!onPrice}
      onClick={() => onPrice?.(price)}
      title={onPrice ? `Limit at ${priceText(price)}` : undefined}
      className="relative flex h-5.5 w-full items-center justify-between px-1.5 t-meta tabular-nums outline-hidden hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.06] disabled:cursor-default"
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 right-0",
          side === "ask" ? "bg-(--g-danger-soft)" : "bg-(--g-st-done-soft)",
        )}
        style={{ width: `${most ? (size / most) * 100 : 0}%` }}
      />
      <span className={cn("relative", side === "ask" ? "text-(--g-danger)" : "text-(--g-st-done-text)")}>
        {priceText(price)}
      </span>
      <span className="relative text-g-2">{sizeText(size)}</span>
    </button>
  )

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <div className="flex flex-col items-end pb-1.5">
        <span className="t-caption text-g-4">Funding (1h)</span>
        <span
          className={cn(
            "t-meta tabular-nums",
            funding === undefined ? "text-g-3" : funding >= 0 ? "text-(--g-st-done-text)" : "text-(--g-danger)",
          )}
        >
          {funding === undefined ? "—" : `${(funding * 100).toFixed(4)}%`}
        </span>
      </div>
      <div className="flex justify-between px-1.5 pb-1 t-caption text-g-4">
        <span>Price</span>
        <span>Size ({unit})</span>
      </div>
      {book ? (
        <>
          <div className="flex flex-col-reverse">
            {asks.map((l) => level(l, "ask"))}
          </div>
          <div className="flex items-center justify-between gap-2 px-1.5 py-1.5">
            <span className="text-[17px] font-semibold text-g-1 tabular-nums">{mid !== undefined ? priceText(mid) : "—"}</span>
            {spread !== undefined && (
              <span className="t-meta text-g-3 tabular-nums">Spread {priceText(spread)}</span>
            )}
          </div>
          <div className="flex flex-col">
            {bids.map((l) => level(l, "bid"))}
          </div>
        </>
      ) : (
        <div className="flex h-56 items-center justify-center">
          <Spinner className="text-g-4" />
        </div>
      )}
    </div>
  )
}

/**
 * An order ticket for a perps market, laid out like a trading app: order
 * type, quantity (USD or the market's units), margin and leverage, what it
 * comes to each side, TP/SL, then Buy / Long or Sell / Short; the order
 * book beside it. Buy or Sell is the submit: onSubmit gets the side.
 */
export function OrderTicket({
  market,
  draft: d,
  onChange,
  onSubmit,
  available,
  limits,
  marginChoice = false,
  busy = false,
  proposed,
  live = true,
}: {
  market: TicketMarket
  draft: TicketDraft
  onChange: (draft: TicketDraft) => void
  onSubmit: (order: TicketOrder) => void
  available: number
  limits?: TicketLimits
  /** The user picks the margin mode (in the app); an agent's rules set it otherwise. */
  marginChoice?: boolean
  busy?: boolean
  /** The side the agent proposed: its button is marked. */
  proposed?: Side
  /** Keep the book and funding fresh (off once it's decided). */
  live?: boolean
}) {
  const id = React.useId()
  const book = useBook(market.name, live).data
  const funding = useFunding(market.name, live)
  const [tried, setTried] = React.useState(false)
  const set = <K extends keyof TicketDraft>(key: K, value: TicketDraft[K]) => onChange({ ...d, [key]: value })
  const unit = unitOf(market.name)
  const mostLeverage = Math.max(1, Math.min(market.maxLeverage, limits?.maxLeverage ?? market.maxLeverage))
  const allowed = (side: Side) => !limits || limits.sides === "both" || limits.sides === side
  const ctx = { available, minOrderUsd: 10, limits, book }
  const problems = ticketProblems(d, market, d.side, ctx)
  const shownProblems = tried || proposed ? problems : []
  const long = figures(d, market, "long", book)
  const short = figures(d, market, "short", book)
  const mine = d.side === "long" ? long : short
  const mid =
    book?.asks[0] && book?.bids[0] ? (book.asks[0].price + book.bids[0].price) / 2 : market.price

  const submit = (side: Side) => {
    setTried(true)
    const next = { ...d, side }
    if (d.side !== side) onChange(next)
    if (ticketProblems(next, market, side, ctx).length) return
    onSubmit(orderOf(next, market, side, book))
  }

  // Switching the unit keeps the same size.
  const switchUnit = () => {
    const q = Number(d.quantity)
    const next = d.unit === "usd" ? "coin" : "usd"
    const step = 10 ** market.szDecimals
    const quantity = !(q > 0)
      ? d.quantity
      : next === "coin"
        ? String(Math.floor((q / mine.entry) * step) / step)
        : (q * mine.entry).toFixed(2)
    onChange({ ...d, unit: next, quantity })
  }

  // Both sides' figures, Buy's first: "a / b".
  const pair = (a: string, b: string) => (
    <span className="truncate tabular-nums">
      <span className="text-(--g-st-done-text)">{a}</span>
      <span className="text-g-4"> / </span>
      <span className="text-(--g-danger)">{b}</span>
    </span>
  )

  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-4 @md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-2.5">
          <Select
            items={[
              { value: "market", label: "Market" },
              { value: "limit", label: "Limit" },
            ]}
            value={d.type}
            disabled={busy}
            onValueChange={(v) =>
              onChange({
                ...d,
                type: v as TicketDraft["type"],
                limitPrice: v === "limit" && !d.limitPrice ? priceText(mid).replace(/,/g, "") : d.limitPrice,
              })
            }
          >
            <SelectTrigger aria-label="Order type" className="h-10 w-full rounded-(--g-r-lg) border-0 bg-foreground/[0.05] px-3 text-[14px] font-medium bg-foreground/[0.05]! shadow-none! hover:bg-foreground/[0.08]!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="market">Market</SelectItem>
                <SelectItem value="limit">Limit</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          {d.type === "limit" && (
            <TicketField
              id={`${id}-limit`}
              label="Limit price (USD)"
              value={d.limitPrice}
              onChange={(v) => set("limitPrice", v)}
              disabled={busy}
              invalid={!!d.limitPrice && !(Number(d.limitPrice) > 0)}
              addon={
                <button
                  type="button"
                  onClick={() => set("limitPrice", priceText(mid).replace(/,/g, ""))}
                  className="shrink-0 rounded-full px-2 py-0.5 t-meta text-primary outline-hidden hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  Mid
                </button>
              }
            />
          )}

          <TicketField
            id={`${id}-qty`}
            label="Quantity"
            value={d.quantity}
            placeholder="0"
            onChange={(v) => set("quantity", v)}
            disabled={busy}
            addon={
              <button
                type="button"
                onClick={switchUnit}
                disabled={busy}
                aria-label={`Enter the quantity in ${d.unit === "usd" ? unit : "USD"}`}
                className="flex shrink-0 items-center gap-1.5 rounded-full px-1.5 py-1 text-[14px] font-medium text-g-2 outline-hidden hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {d.unit === "usd" ? "USD" : unit}
                <ArrowLeftRightIcon className="size-4 text-g-3" />
              </button>
            }
          />

          <div className="flex gap-2">
            {marginChoice ? (
              <Select
                items={[
                  { value: "isolated", label: "Isolated" },
                  { value: "cross", label: "Cross" },
                ]}
                value={market.isolatedOnly ? "isolated" : d.marginMode}
                disabled={busy || market.isolatedOnly}
                onValueChange={(v) => set("marginMode", v as TicketDraft["marginMode"])}
              >
                <SelectTrigger aria-label="Margin mode" className={cn(PILL, "w-full border-0 bg-foreground/[0.05]! shadow-none! hover:bg-foreground/[0.08]!")}>
                  <span className="t-meta text-g-3">Margin</span>
                  <SelectValue className="justify-end text-right" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="isolated">Isolated</SelectItem>
                    <SelectItem value="cross">Cross</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : (
              <span className={cn(PILL, "pointer-events-none")} title="Set by your rules">
                <span className="t-meta text-g-3">Margin</span>
                <span className="capitalize">{d.marginMode}</span>
              </span>
            )}
            <LeveragePicker
              value={d.leverage}
              most={mostLeverage}
              ruled={!!limits && limits.maxLeverage < market.maxLeverage}
              onChange={(v) => set("leverage", v)}
              disabled={busy}
            />
          </div>

          <dl className="flex flex-col gap-1 rounded-(--g-r-lg) px-3 py-2 ring-1 ring-border/70">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 t-meta text-g-3">{d.unit === "usd" ? `Size (${unit})` : "Value"}</dt>
              <dd className="min-w-0 t-meta">
                {d.unit === "usd"
                  ? pair(String(long.size), String(short.size))
                  : pair(money(long.value), money(short.value))}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 t-meta text-g-3">Est. margin</dt>
              <dd className="min-w-0 t-meta">{pair(money(long.margin), money(short.margin))}</dd>
            </div>
            {d.marginMode === "isolated" && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="shrink-0 t-meta text-g-3">Liq. price</dt>
                <dd className="min-w-0 t-meta">
                  {pair(
                    long.liquidation !== undefined ? priceText(long.liquidation) : "—",
                    short.liquidation !== undefined ? priceText(short.liquidation) : "—",
                  )}
                </dd>
              </div>
            )}
          </dl>

          <label className="flex w-fit items-center gap-2.5 py-0.5">
            <Checkbox
              checked={d.tpsl}
              disabled={busy || (!!limits?.requireStopLoss && d.tpsl)}
              onCheckedChange={(v) => set("tpsl", v === true)}
            />
            <span className="t-label text-g-1">TP/SL</span>
            {limits?.requireStopLoss && <span className="t-meta text-g-3">stop loss required</span>}
          </label>
          {d.tpsl && (
            <div className="grid grid-cols-2 gap-2">
              <TicketField
                id={`${id}-tp`}
                label={mine.gain !== undefined && mine.size > 0 ? `TP · ≈ +${money(mine.gain)}` : "Take profit"}
                value={d.takeProfit}
                placeholder="None"
                onChange={(v) => set("takeProfit", v)}
                disabled={busy}
                invalid={!!d.takeProfit && !(Number(d.takeProfit) > 0)}
              />
              <TicketField
                id={`${id}-sl`}
                label={mine.loss !== undefined && mine.size > 0 ? `SL · ≈ -${money(mine.loss)}` : "Stop loss"}
                value={d.stopLoss}
                placeholder="None"
                onChange={(v) => set("stopLoss", v)}
                disabled={busy}
                invalid={!!d.stopLoss && !(Number(d.stopLoss) > 0)}
              />
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            {(["long", "short"] as const).map((side) => {
              const isLong = side === "long"
              return (
                <button
                  key={side}
                  type="button"
                  disabled={busy || !allowed(side)}
                  onClick={() => submit(side)}
                  className={cn(
                    "relative flex h-11 items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-(--g-on-trade) outline-hidden transition-[background-color,transform,opacity] duration-150 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[.98] disabled:opacity-40",
                    isLong ? "bg-(--g-buy) hover:bg-(--g-buy-hover)" : "bg-(--g-sell) hover:bg-(--g-sell-hover)",
                    proposed === side && "ring-2 ring-offset-2 ring-offset-background",
                    proposed === side && (isLong ? "ring-(--g-st-done)/50" : "ring-(--g-danger)/50"),
                  )}
                >
                  {busy && d.side === side && <Spinner />}
                  {isLong ? "Buy / Long" : "Sell / Short"}
                  {proposed === side && (
                    <span className="absolute right-4 rounded-full bg-(--g-on-trade)/20 px-2 py-px text-[11px] font-medium">
                      Proposed
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex justify-between t-meta text-g-3">
            <span>Available to trade</span>
            <span className="text-g-1 tabular-nums">{money(available)}</span>
          </div>

          {shownProblems.length > 0 && (
            <ul role="alert" className="flex flex-col gap-1 t-meta">
              {shownProblems.map((p) => (
                <li key={p} className={tone("short")}>
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>

        <OrderBook
          book={book}
          unit={unit}
          funding={funding}
          onPrice={busy ? undefined : (p) => onChange({ ...d, type: "limit", limitPrice: String(p) })}
          className="hidden @md:flex"
        />
      </div>
    </div>
  )
}
