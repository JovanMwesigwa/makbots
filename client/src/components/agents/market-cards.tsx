"use client"

import * as React from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { ChevronRightIcon, MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react"

import { usePanelOpener } from "@/components/agents/panel-opener"
import { AppMark } from "@/components/apps/apps-catalog"
import { AccountSummary, SideBadge } from "@/components/apps/perps"
import type { CandleBar, CandleSummary, PerpAccount, PerpBook } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import type { PanelKind } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

/*
 * Cards for what a trading app's read-only tools answer: market quotes, an
 * order book, and the account. Chosen by the answer's shape, not the tool, so
 * any venue answering these shapes gets them. Each shows the answer the agent
 * got, so an old card stays as it was when asked.
 */

interface Venue {
  /** The app it came from (its logo), e.g. "hyperliquid". */
  venue: string
  venueName?: string
}

/** One market's numbers when asked. */
export interface Quote {
  /** "BTC", or "xyz:GOLD" on a builder exchange. */
  market: string
  price: number
  change24hPercent: number | null
  fundingHourlyPercent?: number
  openInterestUsd?: number
  volume24hUsd?: number
  maxLeverage?: number
  isolatedOnly?: boolean
}

export type Quotes = Venue & { quotes: Quote[]; note?: string }
export type BookAnswer = Venue & PerpBook
export type AccountAnswer = Venue & { account: PerpAccount; rulesSet?: boolean }

type Answer = Record<string, unknown> | null | undefined

export function quotesOf(output: unknown): Quotes | null {
  const o = output as Answer
  return o?.shown && typeof o.venue === "string" && Array.isArray(o.quotes) && o.quotes.length
    ? (o as unknown as Quotes)
    : null
}

export function bookOf(output: unknown): BookAnswer | null {
  const o = output as Answer
  return o?.shown && typeof o.venue === "string" && typeof o.market === "string" && Array.isArray(o.bids) && Array.isArray(o.asks)
    ? (o as unknown as BookAnswer)
    : null
}

export type CandlesAnswer = Venue & { market: string; interval: string; candles: CandleBar[]; summary: CandleSummary | null }

export function candlesOf(output: unknown): CandlesAnswer | null {
  const o = output as Answer
  return o?.shown &&
    typeof o.venue === "string" &&
    typeof o.market === "string" &&
    typeof o.interval === "string" &&
    Array.isArray(o.candles) &&
    o.candles.length > 1
    ? (o as unknown as CandlesAnswer)
    : null
}

export function perpAccountOf(output: unknown): AccountAnswer | null {
  const o = output as Answer
  const account = o?.account as Partial<PerpAccount> | undefined
  return o?.shown && typeof o.venue === "string" && typeof account?.accountValue === "number" && Array.isArray(account.positions)
    ? (o as unknown as AccountAnswer)
    : null
}

// ---- Numbers ----

/** Prices as trading apps write them: cents above $1, more digits below. */
export function priceText(n: number) {
  if (n >= 1)
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n >= 100 ? 2 : 4 })
  return n.toLocaleString("en-US", { maximumSignificantDigits: 4 })
}
const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const money = (n: number) => usdFormat.format(n)
const signedMoney = (n: number) => `${n > 0 ? "+" : ""}${money(n)}`
const compactFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 })
const compact = (n: number) => compactFormat.format(n)
const percent = (n: number, digits = 2) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`
const tone = (n: number) => (n > 0 ? "text-(--g-st-done-text)" : n < 0 ? "text-(--g-danger)" : "text-g-2")
const symbolOf = (market: string) => market.replace(/^[^:]*:/, "")
const dexOf = (market: string) => (market.includes(":") ? market.slice(0, market.indexOf(":")) : "")

// ---- The frame ----

/** Like the other trading cards: a header line on a soft tray, the body on a sheet, an optional footer. */
export function Panel({
  venue,
  title,
  aside,
  children,
  footer,
}: {
  venue: string
  title: React.ReactNode
  aside?: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <div className="flex w-full max-w-xl flex-col">
      <div className="rounded-(--g-r-xl) bg-foreground/[0.04] p-1 ring-1 ring-border/50">
        <div className="flex h-8 items-center justify-between gap-3 px-3 text-[12px] text-g-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <AppMark appKey={venue} className="size-3.5 shrink-0" />
            <span className="truncate">{title}</span>
          </span>
          {aside && <span className="flex shrink-0 items-center gap-1.5 tabular-nums">{aside}</span>}
        </div>
        <div className="min-w-0 rounded-[calc(var(--g-r-xl)-4px)] bg-background shadow-xs ring-1 ring-border/70">
          {children}
        </div>
        {footer && <div className="flex min-h-9 items-center justify-between gap-3 px-3 pt-1 text-[12px] text-g-3">{footer}</div>}
      </div>
    </div>
  )
}

const FOOTER_LINK =
  "-mr-1.5 flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-g-2 outline-hidden transition-colors hover:bg-foreground/[0.05] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"

export function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={FOOTER_LINK}>
      {children}
      <ChevronRightIcon className="size-3.5" />
    </Link>
  )
}

/**
 * A panel beside the agent's chat (its strategies…), opened from a card in
 * it; outside an agent's chat, a link to the app's page instead.
 */
export function PanelLink({ kind, href, children }: { kind: PanelKind; href: string; children: React.ReactNode }) {
  const openPanel = usePanelOpener()
  if (!openPanel) return <FooterLink href={href}>{children}</FooterLink>
  return (
    <button type="button" className={FOOTER_LINK} onClick={() => openPanel(kind)}>
      {children}
      <ChevronRightIcon className="size-3.5" />
    </button>
  )
}

/** The day's move as a filled pill: green up, red down. */
function ChangePill({ value, className }: { value: number | null; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 min-w-[4.5rem] items-center justify-center rounded-(--g-r-2xs) px-2 text-[12.5px] font-medium tabular-nums",
        value === null || value === 0
          ? "bg-foreground/[0.05] text-g-2"
          : value > 0
            ? "bg-(--g-st-done-soft) text-(--g-st-done-text)"
            : "bg-(--g-danger-soft) text-(--g-danger)",
        className,
      )}
    >
      {value === null ? "—" : percent(value)}
    </span>
  )
}

/** The market's name, and the exchange it's on when it isn't the main one. */
export function MarketName({ market, className }: { market: string; className?: string }) {
  const dex = dexOf(market)
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <span className="truncate">{symbolOf(market)}</span>
      {dex && (
        <span className="shrink-0 rounded-(--g-r-tiny) bg-foreground/[0.06] px-1 text-[10.5px] leading-4 font-medium text-g-3">
          {dex}
        </span>
      )}
    </span>
  )
}

// ---- Quotes ----

function Figure({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate t-meta text-g-3">{label}</dt>
      <dd className={cn("truncate t-body-strong tabular-nums", className ?? "text-g-1")}>{value}</dd>
    </div>
  )
}

/** One market, in full: the price large, the day's move, then funding, open interest, volume and leverage. */
function QuoteHero({ quote: q }: { quote: Quote }) {
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <MarketName market={q.market} className="t-label text-g-2" />
          <span className="text-[28px] leading-8 font-semibold tracking-[-0.02em] text-g-1 tabular-nums">
            ${priceText(q.price)}
          </span>
        </div>
        <ChangePill value={q.change24hPercent} className="mb-1" />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border/60 pt-3 @sm:grid-cols-4">
        <Figure
          label="Funding (1h)"
          value={q.fundingHourlyPercent === undefined ? "—" : percent(q.fundingHourlyPercent, 4)}
          className={q.fundingHourlyPercent === undefined ? undefined : tone(q.fundingHourlyPercent)}
        />
        <Figure label="Open interest" value={q.openInterestUsd === undefined ? "—" : compact(q.openInterestUsd)} />
        <Figure label="24h volume" value={q.volume24hUsd === undefined ? "—" : compact(q.volume24hUsd)} />
        <Figure
          label="Max leverage"
          value={q.maxLeverage ? `${q.maxLeverage}x${q.isolatedOnly ? " · isolated" : ""}` : "—"}
        />
      </dl>
    </div>
  )
}

const SHOWN = 8

/** Several markets, as a watchlist: name and volume, price, the day's move. */
function QuoteList({ quotes }: { quotes: Quote[] }) {
  const [all, setAll] = React.useState(false)
  const rows = all ? quotes : quotes.slice(0, SHOWN)
  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_4.5rem] gap-x-4 border-b border-border/60 px-4 pt-2.5 pb-2 t-caption text-g-4">
        <span>Market</span>
        <span className="text-right">Price</span>
        <span className="text-center">24h</span>
      </div>
      <ul className="flex flex-col divide-y divide-border/50">
        {rows.map((q) => (
          <li
            key={q.market}
            className="grid grid-cols-[minmax(0,1fr)_auto_4.5rem] items-center gap-x-4 px-4 py-2.5"
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <MarketName market={q.market} className="t-body-strong text-g-1" />
              <span className="truncate t-meta text-g-3 tabular-nums">
                {[
                  q.volume24hUsd !== undefined && `Vol ${compact(q.volume24hUsd)}`,
                  q.fundingHourlyPercent !== undefined && `Funding ${percent(q.fundingHourlyPercent, 4)}`,
                  q.maxLeverage && `${q.maxLeverage}x`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <span className="text-right t-body-strong text-g-1 tabular-nums">{priceText(q.price)}</span>
            <ChangePill value={q.change24hPercent} />
          </li>
        ))}
      </ul>
      {quotes.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          className="border-t border-border/60 py-2 t-label text-g-2 outline-hidden transition-colors hover:bg-foreground/[0.03] hover:text-g-1 focus-visible:bg-foreground/[0.05]"
        >
          {all ? "Show fewer" : `Show all ${quotes.length}`}
        </button>
      )}
    </div>
  )
}

/** Market prices the agent looked up: one market in full, several as a watchlist. */
export function QuotesCard({ quotes: answer }: { quotes: Quotes }) {
  const { quotes } = answer
  const name = answer.venueName ?? answer.venue
  return (
    <Panel
      venue={answer.venue}
      title={quotes.length === 1 ? `${symbolOf(quotes[0].market)} · ${name} perp` : `${name} · Markets`}
      aside={quotes.length > 1 ? `${quotes.length} markets` : undefined}
      footer={
        <>
          <span>Prices when asked</span>
          <FooterLink href={`/apps/${answer.venue}`}>Trade</FooterLink>
        </>
      }
    >
      <div className="@container">
        {quotes.length === 1 ? <QuoteHero quote={quotes[0]} /> : <QuoteList quotes={quotes} />}
      </div>
    </Panel>
  )
}

// ---- Order book ----

const BOOK_ROWS = 10

/** An order book: the mid price and spread, how the size leans, then bids beside asks with depth bars. */
export function BookCard({ book }: { book: BookAnswer }) {
  const bids = book.bids.slice(0, BOOK_ROWS)
  const asks = book.asks.slice(0, BOOK_ROWS)
  const bestBid = bids[0]?.price
  const bestAsk = asks[0]?.price
  const mid = bestBid !== undefined && bestAsk !== undefined ? (bestBid + bestAsk) / 2 : bestBid ?? bestAsk
  const spread = bestBid !== undefined && bestAsk !== undefined ? bestAsk - bestBid : undefined
  const bidSize = bids.reduce((t, l) => t + l.size, 0)
  const askSize = asks.reduce((t, l) => t + l.size, 0)
  const bidShare = bidSize + askSize ? (bidSize / (bidSize + askSize)) * 100 : 50
  const most = Math.max(...bids.map((l) => l.size), ...asks.map((l) => l.size), 0)
  const unit = symbolOf(book.market)
  const size = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 })
  const depth = Math.max(bids.length, asks.length)
  const bar = (n: number) => `${most ? (n / most) * 100 : 0}%`

  return (
    <Panel
      venue={book.venue}
      title={`${symbolOf(book.market)} · Order book`}
      aside={book.venueName}
      footer={
        <>
          <span>Book when asked · best {depth} each side</span>
          <FooterLink href={`/apps/${book.venue}`}>Trade</FooterLink>
        </>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="t-meta text-g-3">Mid price</span>
            <span className="text-[24px] leading-7 font-semibold tracking-[-0.02em] text-g-1 tabular-nums">
              {mid === undefined ? "—" : `$${priceText(mid)}`}
            </span>
          </div>
          {spread !== undefined && mid !== undefined && (
            <div className="flex flex-col items-end gap-1">
              <span className="t-meta text-g-3">Spread</span>
              <span className="t-body-strong text-g-1 tabular-nums">
                {priceText(spread)}{" "}
                <span className="t-meta text-g-3">({((spread / mid) * 100).toFixed(3)}%)</span>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex h-1.5 overflow-hidden rounded-full">
            <span className="bg-(--g-buy)" style={{ width: `${bidShare}%` }} />
            <span className="flex-1 bg-(--g-sell)" />
          </div>
          <div className="flex justify-between t-meta tabular-nums">
            <span className="text-(--g-st-done-text)">Bids {bidShare.toFixed(0)}%</span>
            <span className="text-(--g-danger)">Asks {(100 - bidShare).toFixed(0)}%</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-1">
          <div className="flex justify-between px-1.5 pb-1 t-caption text-g-4">
            <span>Size ({unit})</span>
            <span>Bid</span>
          </div>
          <div className="flex justify-between px-1.5 pb-1 t-caption text-g-4">
            <span>Ask</span>
            <span>Size ({unit})</span>
          </div>
          {Array.from({ length: depth }, (_, i) => {
            const bid = bids[i]
            const ask = asks[i]
            return (
              <React.Fragment key={i}>
                <div className="relative flex h-6 items-center justify-between px-1.5 t-meta tabular-nums">
                  {bid && (
                    <>
                      <span aria-hidden="true" className="absolute inset-y-0.5 right-0 rounded-l-[3px] bg-(--g-st-done-soft)" style={{ width: bar(bid.size) }} />
                      <span className="relative text-g-2">{size(bid.size)}</span>
                      <span className="relative font-medium text-(--g-st-done-text)">{priceText(bid.price)}</span>
                    </>
                  )}
                </div>
                <div className="relative flex h-6 items-center justify-between px-1.5 t-meta tabular-nums">
                  {ask && (
                    <>
                      <span aria-hidden="true" className="absolute inset-y-0.5 left-0 rounded-r-[3px] bg-(--g-danger-soft)" style={{ width: bar(ask.size) }} />
                      <span className="relative font-medium text-(--g-danger)">{priceText(ask.price)}</span>
                      <span className="relative text-g-2">{size(ask.size)}</span>
                    </>
                  )}
                </div>
              </React.Fragment>
            )
          })}
        </div>
      </div>
    </Panel>
  )
}

// ---- The account ----

/** The account as the agent saw it: its value and P&L, then each position and waiting order, read-only. */
export function AccountCard({ account: answer }: { account: AccountAnswer }) {
  const { account } = answer
  const name = answer.venueName ?? answer.venue
  const empty = !account.positions.length && !account.orders.length
  return (
    <Panel
      venue={answer.venue}
      title={`${name} · Account`}
      aside={
        answer.rulesSet === undefined ? undefined : (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium",
              answer.rulesSet ? "bg-(--g-st-done-soft) text-(--g-st-done-text)" : "bg-(--g-st-needs-soft) text-(--g-st-needs-text)",
            )}
          >
            {answer.rulesSet ? "Rules set" : "No rules yet"}
          </span>
        )
      }
      footer={
        <>
          <span>Account when asked</span>
          <FooterLink href={`/apps/${answer.venue}`}>Manage</FooterLink>
        </>
      }
    >
      <div className="flex flex-col gap-3 p-3">
        <AccountSummary account={account} compact />
        {empty ? (
          <p className="px-1 pb-1 t-meta text-g-3">
            No open positions or orders.
            {account.accountValue === 0 && " Deposit USDC to start trading."}
          </p>
        ) : (
          <div className="flex flex-col">
            {account.positions.length > 0 && (
              <>
                <span className="px-1 pb-1 t-caption text-g-4">Positions ({account.positions.length})</span>
                <ul className="flex flex-col divide-y divide-border/50">
                  {account.positions.map((p) => (
                    <li key={p.market} className="flex items-center justify-between gap-3 px-1 py-2.5">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex items-center gap-2">
                          <MarketName market={p.market} className="t-body-strong text-g-1" />
                          <SideBadge isLong={p.isLong} leverage={p.leverage} />
                        </span>
                        <span className="truncate t-meta text-g-3 tabular-nums">
                          {p.size} {symbolOf(p.market)} · entry {priceText(p.entryPx)} · mark {priceText(p.markPx)}
                          {p.liquidationPx ? ` · liq. ${priceText(p.liquidationPx)}` : ""}
                        </span>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className={cn("t-body-strong tabular-nums", tone(p.unrealizedPnl))}>
                          {signedMoney(p.unrealizedPnl)}
                        </span>
                        <span className={cn("t-meta tabular-nums", tone(p.returnOnEquity))}>
                          {percent(p.returnOnEquity * 100)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {account.orders.length > 0 && (
              <>
                <span className={cn("px-1 pb-1 t-caption text-g-4", account.positions.length > 0 && "pt-2")}>
                  Orders ({account.orders.length})
                </span>
                <ul className="flex flex-col divide-y divide-border/50">
                  {account.orders.map((o) => (
                    <li key={o.orderId} className="flex items-center justify-between gap-3 px-1 py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <SideBadge isLong={o.side === "buy"} label={o.side === "buy" ? "Buy" : "Sell"} />
                        <MarketName market={o.market} className="t-label text-g-1" />
                        <span className="truncate t-meta text-g-3">{o.kind}</span>
                      </span>
                      <span className="shrink-0 t-meta text-g-2 tabular-nums">
                        {o.size} @ {priceText(o.triggerPx ?? o.price)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </Panel>
  )
}

// ---- Candles ----

const CHART_H = 168
const BAR_W = 10
/** The fewest candles a zoom shows, and how much one step zooms. */
const MIN_VISIBLE = 12
const ZOOM_STEP = 1.25
const INTERVALS = ["5m", "15m", "1h", "4h", "1d"] as const
type Interval = (typeof INTERVALS)[number]

/** Where a price sits on the chart, from the top (0) to the bottom (CHART_H). */
const yOf = (price: number, low: number, high: number) => ((high - price) / (high - low || 1)) * CHART_H

/** A candle's time, short: the hour for intraday candles, the day for daily ones. */
function timeText(t: number, interval: string) {
  const d = new Date(t)
  return interval === "1d"
    ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

/** A level across the chart (a recent high or low), with its price at the right edge; hidden when out of view. */
function Level({ price, low, high, label }: { price: number; low: number; high: number; label: string }) {
  if (price < low || price > high) return null
  const top = (yOf(price, low, high) / CHART_H) * 100
  return (
    <div className="pointer-events-none absolute inset-x-0" style={{ top: `${top}%` }}>
      <div className="border-t border-dashed border-g-4/70" />
      <span className="absolute right-1 -translate-y-1/2 rounded-(--g-r-tiny) bg-background/90 px-1 text-[10.5px] leading-4 text-g-3 tabular-nums">
        {label} ${priceText(price)}
      </span>
    </div>
  )
}

/** The visible window: [from, to) over the candles. */
type View = { from: number; to: number }

const clampView = (from: number, size: number, total: number): View => {
  const n = Math.min(Math.max(Math.round(size), Math.min(MIN_VISIBLE, total)), total)
  const start = Math.min(Math.max(Math.round(from), 0), total - n)
  return { from: start, to: start + n }
}

function ChartButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded-(--g-r-2xs) text-g-3 outline-hidden transition-colors hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  )
}

/**
 * The candles drawn to the card's width: green up, red down, wicks to the
 * high and low, the 20-candle average over them. Zoom with a pinch,
 * Ctrl/⌘ + wheel or the buttons; pan by dragging or a sideways swipe;
 * hover for a candle's prices. A plain wheel still scrolls the chat.
 */
function CandleChart({
  candles,
  summary,
  interval,
}: {
  candles: CandleBar[]
  summary: CandleSummary | null
  interval: string
}) {
  const total = candles.length
  const [view, setView] = React.useState<View>({ from: 0, to: total })
  const [hover, setHover] = React.useState<number | null>(null)
  const box = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<{ x: number; from: number } | null>(null)
  // The view for event handlers (pointer and wheel), kept in step after each render.
  const viewRef = React.useRef(view)
  React.useLayoutEffect(() => {
    viewRef.current = view
  }, [view])

  const size = view.to - view.from
  /** The candle index under a point on screen. */
  const indexAt = React.useCallback(
    (clientX: number) => {
      const rect = box.current?.getBoundingClientRect()
      if (!rect?.width) return null
      const v = viewRef.current
      const i = v.from + Math.floor(((clientX - rect.left) / rect.width) * (v.to - v.from))
      return Math.min(Math.max(i, v.from), v.to - 1)
    },
    [],
  )
  const zoom = React.useCallback(
    (factor: number, anchor = 0.5) => {
      const v = viewRef.current
      const n = v.to - v.from
      const next = n * factor
      setView(clampView(v.from + (n - next) * anchor, next, total))
    },
    [total],
  )

  // Wheel: Ctrl/⌘ (and trackpad pinches, which send it) zooms at the pointer;
  // a sideways swipe pans; anything else scrolls the chat as usual.
  React.useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        zoom(Math.exp(e.deltaY * 0.01), (e.clientX - rect.left) / rect.width)
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault()
        const v = viewRef.current
        const n = v.to - v.from
        setView(clampView(v.from + (e.deltaX / rect.width) * n, n, total))
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [zoom, total])

  const shown = candles.slice(view.from, view.to)
  const low = Math.min(...shown.map((k) => k.l))
  const high = Math.max(...shown.map((k) => k.h))
  const average = candles.map((_, i) =>
    i >= 19 ? candles.slice(i - 19, i + 1).reduce((sum, k) => sum + k.c, 0) / 20 : null,
  )
  const path = average
    .slice(view.from, view.to)
    .map((v, i) => (v === null ? null : `${i * BAR_W + BAR_W / 2},${yOf(v, low, high).toFixed(2)}`))
    .filter(Boolean)
    .join(" L")
  const picked = hover !== null ? candles[hover] : null
  const zoomed = size < total

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-6 items-center gap-2 text-[11.5px] text-g-3 tabular-nums">
        {picked ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 truncate">
            <span className="text-g-2">{timeText(picked.t, interval)}</span>
            <span>O <span className="text-g-1">{priceText(picked.o)}</span></span>
            <span>H <span className="text-g-1">{priceText(picked.h)}</span></span>
            <span>L <span className="text-g-1">{priceText(picked.l)}</span></span>
            <span>C <span className={picked.c >= picked.o ? "text-(--g-st-done-text)" : "text-(--g-danger)"}>{priceText(picked.c)}</span></span>
          </span>
        ) : (
          <span className="truncate">
            {timeText(shown[0].t, interval)} – {timeText(shown.at(-1)!.t, interval)}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center">
          <ChartButton label="Zoom out" onClick={() => zoom(ZOOM_STEP)} disabled={!zoomed}>
            <MinusIcon className="size-3.5" />
          </ChartButton>
          <ChartButton label="Zoom in" onClick={() => zoom(1 / ZOOM_STEP)} disabled={size <= Math.min(MIN_VISIBLE, total)}>
            <PlusIcon className="size-3.5" />
          </ChartButton>
          <ChartButton label="Show all" onClick={() => setView({ from: 0, to: total })} disabled={!zoomed}>
            <RotateCcwIcon className="size-3.5" />
          </ChartButton>
        </span>
      </div>
      <div
        ref={box}
        className={cn("relative touch-pan-y select-none", zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair")}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          drag.current = { x: e.clientX, from: viewRef.current.from }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          const rect = box.current?.getBoundingClientRect()
          if (d && rect?.width) {
            const n = viewRef.current.to - viewRef.current.from
            setView(clampView(d.from - ((e.clientX - d.x) / rect.width) * n, n, total))
          }
          setHover(indexAt(e.clientX))
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => {
          if (!drag.current) setHover(null)
        }}
        onDoubleClick={() => setView({ from: 0, to: total })}
      >
        <svg
          viewBox={`0 0 ${size * BAR_W} ${CHART_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Price chart: from ${priceText(shown[0].o)} to ${priceText(shown.at(-1)!.c)}`}
          className="block h-42 w-full"
        >
          {hover !== null && hover >= view.from && hover < view.to && (
            <line
              x1={(hover - view.from) * BAR_W + BAR_W / 2}
              x2={(hover - view.from) * BAR_W + BAR_W / 2}
              y1={0}
              y2={CHART_H}
              stroke="var(--g-line-2)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {shown.map((k, i) => {
            const up = k.c >= k.o
            const x = i * BAR_W
            const top = yOf(Math.max(k.o, k.c), low, high)
            const bottom = yOf(Math.min(k.o, k.c), low, high)
            return (
              <g key={k.t} className={up ? "text-(--g-st-done)" : "text-(--g-danger)"}>
                <line
                  x1={x + BAR_W / 2}
                  x2={x + BAR_W / 2}
                  y1={yOf(k.h, low, high)}
                  y2={yOf(k.l, low, high)}
                  stroke="currentColor"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <rect x={x + 2} width={BAR_W - 4} y={top} height={Math.max(bottom - top, 0.8)} fill="currentColor" />
              </g>
            )
          })}
          {path && (
            <path
              d={`M${path}`}
              fill="none"
              stroke="var(--g-accent)"
              strokeWidth={1.25}
              strokeOpacity={0.7}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {summary && (
          <>
            <Level price={summary.recentHigh} low={low} high={high} label="Recent high" />
            <Level price={summary.recentLow} low={low} high={high} label="Recent low" />
          </>
        )}
      </div>
    </div>
  )
}

const TREND = { up: "Up", down: "Down", sideways: "Sideways" } as const

/**
 * A market's price history as a chart, with what it says: the move, trend,
 * levels, how far it normally moves, and stops outside that. Opens on the
 * candles the agent read; another interval loads live ones.
 */
export function CandlesCard({ candles: answer }: { candles: CandlesAnswer }) {
  const trpc = useTRPC()
  const asked = answer.interval as Interval
  const [interval, setInterval] = React.useState<Interval>(asked)
  const live = useQuery({
    ...trpc.hyperliquid.candles.queryOptions({ market: answer.market, interval, count: 150 }),
    enabled: interval !== asked,
  })
  const data = interval === asked ? answer : (live.data ?? null)
  const candles = data?.candles ?? []
  const summary = data?.summary ?? null
  const name = answer.venueName ?? answer.venue
  const last = candles.at(-1)
  const change = summary?.changePercent ?? (last ? ((last.c - candles[0].o) / candles[0].o) * 100 : null)

  return (
    <Panel
      venue={answer.venue}
      title={
        <span className="flex items-center gap-1.5">
          <MarketName market={answer.market} />
          <span>· {name} perp</span>
        </span>
      }
      aside={
        <span role="radiogroup" aria-label="Candle length" className="flex gap-0.5">
          {INTERVALS.map((i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={i === interval}
              onClick={() => setInterval(i)}
              className={cn(
                "rounded-(--g-r-2xs) px-1.5 py-0.5 text-[11.5px] outline-hidden transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50",
                i === interval ? "bg-background text-g-1 shadow-(--g-sh-seg-thumb) dark:bg-foreground/[0.12]" : "text-g-3",
              )}
            >
              {i}
            </button>
          ))}
        </span>
      }
      footer={
        <>
          <span>{interval === asked ? "Prices when asked" : "Live"} · line: 20-candle average · pinch or drag to zoom</span>
          <FooterLink href={`/apps/${answer.venue}`}>Trade</FooterLink>
        </>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <span className="t-meta text-g-3">Last close</span>
            <span className="text-[22px] leading-7 font-semibold tracking-tight text-g-1 tabular-nums">
              {last ? `$${priceText(last.c)}` : "—"}
            </span>
          </div>
          <ChangePill value={change} />
        </div>
        {candles.length > 1 ? (
          // Keyed by interval: another one starts zoomed out.
          <CandleChart key={interval} candles={candles} summary={summary} interval={interval} />
        ) : (
          <div className="flex h-[calc(10.5rem+1.875rem)] items-center justify-center t-meta text-g-3">
            {live.isError ? "Couldn't load these candles." : "Loading…"}
          </div>
        )}
        {summary && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border/60 pt-3 sm:grid-cols-4">
            <Figure
              label="Trend"
              value={summary.trend ? TREND[summary.trend] : "—"}
              className={
                summary.trend === "up"
                  ? "text-(--g-st-done-text)"
                  : summary.trend === "down"
                    ? "text-(--g-danger)"
                    : undefined
              }
            />
            <Figure
              label="Typical move"
              value={summary.atr !== undefined ? `$${priceText(summary.atr)} · ${summary.atrPercent}%` : "—"}
            />
            <Figure
              label="Stop for a long"
              value={summary.stopForLong !== undefined ? `$${priceText(summary.stopForLong)}` : "—"}
            />
            <Figure
              label="Stop for a short"
              value={summary.stopForShort !== undefined ? `$${priceText(summary.stopForShort)}` : "—"}
            />
          </dl>
        )}
      </div>
    </Panel>
  )
}
