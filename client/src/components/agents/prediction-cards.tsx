"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, FlaskConicalIcon } from "lucide-react"

import { FooterLink, Panel } from "@/components/agents/market-cards"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import type { PredictionEvent, PredictionMarket, PredictionPosition } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/*
 * Cards for what a prediction-market app answers: markets and their odds,
 * one market's odds over time, a paper bet, and the paper positions. Chosen
 * by the answer's shape, not the tool. Each shows the answer the agent got,
 * so an old card stays as it was when asked (positions' sell buttons act now).
 */

interface Venue {
  venue: string
  venueName?: string
}

export type OddsAnswer = Venue & { query: string | null; events: PredictionEvent[] }

export type PredictionMarketAnswer = Venue & {
  url: string
  market: PredictionMarket
  outcome: string
  range: string
  history: { timestamp: number; price: number }[]
  bestBid: number | null
  bestAsk: number | null
}

export type PaperBetAnswer = Venue & {
  paper: true
  position: PredictionPosition
  fill?: { usd: number; shares: number; avgPrice: number; partial: boolean }
  addedTo?: boolean
}

export type PaperPositionsAnswer = Venue & { paper: true; open: PredictionPosition[]; closed: PredictionPosition[] }

type Answer = Record<string, unknown> | null | undefined

export function oddsOf(output: unknown): OddsAnswer | null {
  const o = output as Answer
  return o?.shown && typeof o.venue === "string" && Array.isArray(o.events) ? (o as unknown as OddsAnswer) : null
}

export function predictionMarketOf(output: unknown): PredictionMarketAnswer | null {
  const o = output as Answer
  const market = o?.market as Partial<PredictionMarket> | undefined
  return o?.shown && typeof o.venue === "string" && Array.isArray(market?.outcomes) && Array.isArray(o.history)
    ? (o as unknown as PredictionMarketAnswer)
    : null
}

export function paperBetOf(output: unknown): PaperBetAnswer | null {
  const o = output as Answer
  const position = o?.position as Partial<PredictionPosition> | undefined
  return o?.paper === true && typeof position?.outcome === "string" && typeof position.question === "string"
    ? (o as unknown as PaperBetAnswer)
    : null
}

export function paperPositionsOf(output: unknown): PaperPositionsAnswer | null {
  const o = output as Answer
  return o?.paper === true && Array.isArray(o.open) && Array.isArray(o.closed) ? (o as unknown as PaperPositionsAnswer) : null
}

// ---- Numbers ----

/** A price as a chance: 0.625 → "62.5%", below 1% with more digits. */
export function chanceText(price: number) {
  const pct = price * 100
  if (pct > 0 && pct < 1) return "<1%"
  if (pct < 100 && pct > 99) return ">99%"
  return `${Number(pct.toFixed(pct >= 10 ? 0 : 1))}%`
}
const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const money = (n: number) => usdFormat.format(n)
const signedMoney = (n: number) => `${n > 0 ? "+" : ""}${money(n)}`
const compactUsd = (n: number) =>
  `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`
const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null
const cents = (price: number) => `${Number((price * 100).toFixed(1))}¢`

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="-mr-1.5 flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-g-2 outline-hidden transition-colors hover:bg-foreground/[0.05] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {children}
      <ArrowUpRightIcon className="size-3.5" />
    </a>
  )
}

function PaperBadge() {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-(--g-st-researching-soft) px-2 text-[11px] font-medium text-(--g-st-researching-text)">
      <FlaskConicalIcon className="size-3" />
      Paper
    </span>
  )
}

/** A result in money: green gain, red loss. */
function Pnl({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return <span className={cn("text-g-3", className)}>—</span>
  return (
    <span
      className={cn(
        "tabular-nums",
        value > 0 ? "text-(--g-st-done-text)" : value < 0 ? "text-(--g-danger)" : "text-g-2",
        className,
      )}
    >
      {signedMoney(value)}
    </span>
  )
}

/** An outcome's chance as a bar filled to it, the name on it and the number after. */
function OddsBar({ name, price, lead = false }: { name: string; price: number; lead?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative h-7 min-w-0 flex-1 overflow-hidden rounded-(--g-r-2xs) bg-foreground/[0.04]">
        <div
          className={cn("absolute inset-y-0 left-0", lead ? "bg-(--g-accent-soft-2)" : "bg-foreground/[0.06]")}
          style={{ width: `${Math.max(0, Math.min(1, price)) * 100}%` }}
        />
        <span className="relative flex h-full items-center truncate px-2.5 text-[13px] text-g-1">{name}</span>
      </div>
      <span
        className={cn(
          "w-12 shrink-0 text-right text-[13px] font-medium tabular-nums",
          lead ? "text-(--g-accent-text)" : "text-g-2",
        )}
      >
        {chanceText(price)}
      </span>
    </div>
  )
}

/** A market's line in an event: its own label (or question), backed by its first outcome ("Yes"). */
function MarketOdds({ market, many, lead }: { market: PredictionMarket; many: boolean; lead: boolean }) {
  // An event with one yes/no market shows both outcomes; with several, each market's "Yes".
  if (!many)
    return (
      <div className="flex flex-col gap-1.5">
        {market.outcomes.map((o, i) => (
          <OddsBar key={o.name} name={o.name} price={o.price} lead={i === 0 ? o.price >= 0.5 : o.price > 0.5} />
        ))}
      </div>
    )
  const first = market.outcomes[0]
  return first ? <OddsBar name={market.label ?? market.question} price={first.price} lead={lead} /> : null
}

const MARKETS_SHOWN = 5

export function OddsCard({ odds }: { odds: OddsAnswer }) {
  return (
    <Panel
      venue={odds.venue}
      title={odds.query ? `${odds.venueName ?? "Polymarket"} · ${odds.query}` : `${odds.venueName ?? "Polymarket"} · most traded today`}
      footer={
        <>
          <span>Odds are what traders pay, not facts</span>
          <FooterLink href={`/apps/${odds.venue}`}>Paper bets</FooterLink>
        </>
      }
    >
      {odds.events.length === 0 ? (
        <p className="px-4 py-5 text-[13px] text-g-3">No open markets found{odds.query ? ` for “${odds.query}”` : ""}.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {odds.events.map((event) => {
            const many = event.markets.length > 1
            const shown = event.markets.slice(0, MARKETS_SHOWN)
            return (
              <li key={event.id} className="flex flex-col gap-2.5 px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <a
                    href={event.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 text-[14px] leading-5 font-medium text-g-1 hover:underline"
                  >
                    {event.title}
                  </a>
                </div>
                <div className="flex flex-col gap-1.5">
                  {shown.map((m, i) => (
                    <MarketOdds key={m.id} market={m} many={many} lead={i === 0} />
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-g-3 tabular-nums">
                  <span>{compactUsd(event.volume24hUsd)} traded today</span>
                  <span>{compactUsd(event.volumeUsd)} in all</span>
                  {event.endDate && <span>Decided by {dateText(event.endDate)}</span>}
                  {event.markets.length > MARKETS_SHOWN && <span>+{event.markets.length - MARKETS_SHOWN} more</span>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

/** An outcome's price over time, as a line from 0% to 100%. */
function OddsChart({ history }: { history: { timestamp: number; price: number }[] }) {
  const W = 520
  const H = 120
  if (history.length < 2) return null
  const t0 = history[0].timestamp
  const t1 = history.at(-1)!.timestamp
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W
  const y = (p: number) => 4 + (1 - p) * (H - 8)
  const line = history.map((p, i) => `${i ? "L" : "M"}${x(p.timestamp).toFixed(1)},${y(p.price).toFixed(1)}`).join(" ")
  const area = `${line} L${W},${H} L0,${H} Z`
  const last = history.at(-1)!
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-28 w-full overflow-visible" aria-hidden>
      {[0.25, 0.5, 0.75].map((g) => (
        <line key={g} x1={0} x2={W} y1={y(g)} y2={y(g)} className="stroke-border/70" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}
      <path d={area} className="fill-(--g-accent-soft)" />
      <path d={line} fill="none" className="stroke-(--g-accent)" strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(last.timestamp)} cy={y(last.price)} r={3} className="fill-(--g-accent)" />
    </svg>
  )
}

const RANGE_WORDS: Record<string, string> = { "1d": "today", "1w": "this week", "1m": "this month", max: "since it opened" }

export function PredictionMarketCard({ answer }: { answer: PredictionMarketAnswer }) {
  const { market, history } = answer
  const first = history[0]?.price
  const last = history.at(-1)?.price
  const move = first !== undefined && last !== undefined ? last - first : null
  return (
    <Panel
      venue={answer.venue}
      title={answer.venueName ?? "Polymarket"}
      aside={market.closed ? <span>{market.winner ? `Decided: ${market.winner}` : "Trading stopped"}</span> : undefined}
      footer={
        <>
          <span className="tabular-nums">
            {compactUsd(market.volumeUsd)} traded{market.endDate ? ` · decided by ${dateText(market.endDate)}` : ""}
          </span>
          <ExternalLink href={answer.url}>Polymarket</ExternalLink>
        </>
      }
    >
      <div className="flex flex-col gap-3 px-4 py-3.5">
        <p className="text-[14px] leading-5 font-medium text-g-1">{market.question}</p>
        <div className="flex flex-col gap-1.5">
          {market.outcomes.map((o) => (
            <OddsBar key={o.name} name={o.name} price={o.price} lead={o.name === answer.outcome} />
          ))}
        </div>
        {history.length > 1 && (
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2 text-[12px] text-g-3">
              <span>
                {answer.outcome}, {RANGE_WORDS[answer.range] ?? answer.range}
              </span>
              {move !== null && (
                <span
                  className={cn(
                    "tabular-nums",
                    move > 0 ? "text-(--g-st-done-text)" : move < 0 ? "text-(--g-danger)" : "text-g-3",
                  )}
                >
                  {move > 0 ? "+" : ""}
                  {Number((move * 100).toFixed(1))} pts
                </span>
              )}
            </div>
            <OddsChart history={history} />
          </div>
        )}
        {(answer.bestBid !== null || answer.bestAsk !== null) && (
          <div className="flex gap-3 text-[12px] text-g-3 tabular-nums">
            {answer.bestAsk !== null && <span>Buy {answer.outcome} at {cents(answer.bestAsk)}</span>}
            {answer.bestBid !== null && <span>Sell at {cents(answer.bestBid)}</span>}
          </div>
        )}
      </div>
    </Panel>
  )
}

/** A position's words: shares at their price, and its value or result. */
function PositionLine({ p }: { p: PredictionPosition }) {
  return (
    <span className="text-[12px] text-g-3 tabular-nums">
      {Number(p.shares.toFixed(2))} shares at {cents(p.avgPrice)} · {money(p.costUsd)}
      {p.status === "open" && p.valueUsd !== null && <> · worth {money(p.valueUsd)}</>}
      {p.status === "sold" && p.proceedsUsd !== null && <> · sold for {money(p.proceedsUsd)}</>}
      {p.status === "resolved" && <> · {p.exitPrice === 1 ? "won" : "lost"}</>}
    </span>
  )
}

function usePaperSell() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return useMutation(
    trpc.polymarket.sell.mutationOptions({
      onSettled: () => queryClient.invalidateQueries(trpc.polymarket.positions.queryFilter()),
    }),
  )
}

/** A paper position as a row: its question, outcome, numbers and result, and selling it while open. */
export function PredictionPositionRow({ position: p }: { position: PredictionPosition }) {
  const sell = usePaperSell()
  const [confirm, setConfirm] = React.useState(false)
  const error = sell.error ? errorInfo(sell.error).message : null
  const sold = sell.data?.position
  const shown = sold ?? p
  return (
    <li className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <a href={shown.url} target="_blank" rel="noreferrer" className="min-w-0 text-[13.5px] leading-5 text-g-1 hover:underline">
          {shown.question}
        </a>
        <Pnl value={shown.pnlUsd} className="shrink-0 text-[13px] font-medium" />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex h-5 items-center rounded-full bg-(--g-accent-soft) px-2 text-[11px] font-medium text-(--g-accent-text)">
          {shown.outcome}
          {shown.price !== null && shown.status === "open" ? ` · ${chanceText(shown.price)}` : ""}
        </span>
        <PositionLine p={shown} />
        {shown.status === "open" && (
          <span className="ml-auto flex items-center gap-1.5">
            {confirm && !sell.isPending && (
              <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>
                Keep
              </Button>
            )}
            <Button
              size="xs"
              variant={confirm ? "secondary" : "ghost"}
              disabled={sell.isPending}
              onClick={() => (confirm ? sell.mutate({ id: p.id }) : setConfirm(true))}
            >
              {sell.isPending && <Spinner data-icon="inline-start" />}
              {confirm ? "Sell at the bids" : "Sell"}
            </Button>
          </span>
        )}
      </div>
      {error && <p className="text-[12px] text-(--g-danger)">{error}</p>}
    </li>
  )
}

export function PaperBetCard({ bet }: { bet: PaperBetAnswer }) {
  const p = bet.position
  const title =
    p.status === "open"
      ? bet.addedTo
        ? "Added to a paper bet"
        : "Paper bet placed"
      : p.status === "sold"
        ? "Paper bet sold"
        : "Paper bet decided"
  return (
    <Panel
      venue={bet.venue}
      title={title}
      aside={<PaperBadge />}
      footer={
        <>
          <span>No money moved</span>
          <FooterLink href={`/apps/${bet.venue}`}>Paper bets</FooterLink>
        </>
      }
    >
      <div className="flex flex-col gap-2 px-4 py-3.5">
        <a href={p.url} target="_blank" rel="noreferrer" className="text-[14px] leading-5 font-medium text-g-1 hover:underline">
          {p.question}
        </a>
        {bet.fill && (
          <p className="text-[13px] text-g-2 tabular-nums">
            {money(bet.fill.usd)} on <span className="font-medium text-g-1">{p.outcome}</span>:{" "}
            {Number(bet.fill.shares.toFixed(2))} shares at {cents(bet.fill.avgPrice)}. Pays {money(bet.fill.shares)} if{" "}
            {p.outcome} wins.
            {bet.fill.partial && " The book ran out before the whole amount filled."}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <PositionLine p={p} />
          {p.status !== "open" && <Pnl value={p.pnlUsd} className="ml-auto text-[13px] font-medium" />}
        </div>
      </div>
    </Panel>
  )
}

export function PaperPositionsCard({ positions }: { positions: PaperPositionsAnswer }) {
  const all = [...positions.open, ...positions.closed.slice(0, 5)]
  return (
    <Panel
      venue={positions.venue}
      title={`${positions.venueName ?? "Polymarket"} · paper bets`}
      aside={<PaperBadge />}
      footer={
        <>
          <span>{positions.open.length} open</span>
          <FooterLink href={`/apps/${positions.venue}`}>All paper bets</FooterLink>
        </>
      }
    >
      {all.length === 0 ? (
        <p className="px-4 py-5 text-[13px] text-g-3">No paper bets yet.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {all.map((p) => (
            <PredictionPositionRow key={p.id} position={p} />
          ))}
        </ul>
      )}
    </Panel>
  )
}
