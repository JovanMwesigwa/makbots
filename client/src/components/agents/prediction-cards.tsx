"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { ArrowUpRightIcon, CircleDollarSignIcon, FlaskConicalIcon, TicketIcon, XIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useChatSender } from "@/components/agents/chat-sender"
import { LiveButton, PracticeButton } from "@/components/agents/mode-buttons"
import { Panel, PanelLink } from "@/components/agents/market-cards"
import { AutomateButton } from "@/components/agents/playbook-offer"
import { AppMark } from "@/components/apps/apps-catalog"
import { FinishedGroup } from "@/components/apps/finished-group"
import { DrawnCheck } from "@/components/kokonutui/ai-schedule"
import { useAnimation } from "@/hooks/use-animation"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import type {
  PredictionEvent,
  PredictionMarket,
  PredictionOutcome,
  PredictionPosition,
  PredictionTeam,
} from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/*
 * Cards for what a prediction-market app answers: markets and their odds,
 * one market's odds over time, a bet (paper or live), the positions, and a
 * live bet or betting rules to approve. Chosen
 * by the answer's shape, not the tool. Each shows the answer the agent got,
 * so an old card stays as it was when asked (positions' sell buttons act now).
 */

/** One venue's answer (venue, venueName), or several venues' (venues: each event names its own). */
interface Venue {
  venue?: string
  venueName?: string
  venues?: string[]
}

export type OddsAnswer = Venue & {
  query: string | null
  category?: string | null
  /** A brief of markets worth a look (prediction_opportunities): each event says why. */
  opportunities?: boolean
  events: (PredictionEvent & { why?: string[] })[]
}

export type PredictionMarketAnswer = Venue & {
  url: string
  market: PredictionMarket
  outcome: string
  range: string
  history: { timestamp: number; price: number }[]
  bestBid: number | null
  bestAsk: number | null
}

export type BetAnswer = Venue & {
  venue: string
  /** Paper (pretend dollars) or live (from the user's own account on the venue). */
  paper: boolean
  position: PredictionPosition
  fill?: { usd: number; shares: number; avgPrice: number; partial: boolean }
  addedTo?: boolean
}

export type PositionsAnswer = Venue & { open: PredictionPosition[]; closed: PredictionPosition[] }

type Answer = Record<string, unknown> | null | undefined


/** Whether a venue takes live bets, and whether the user's own account there is ready for them. */
export function useLiveVenue(venue: string) {
  const trpc = useTRPC()
  const venues = useQuery({ ...trpc.predictions.venues.queryOptions(), staleTime: 60_000 })
  const takesLive = venues.data?.some((v) => v.key === venue && v.live) ?? false
  const polymarket = useQuery({ ...trpc.polymarket.account.queryOptions(), enabled: takesLive && venue === "polymarket" })
  const limitless = useQuery({ ...trpc.limitless.account.queryOptions(), enabled: takesLive && venue === "limitless" })
  const ready =
    venue === "polymarket"
      ? polymarket.data?.connected === true && polymarket.data.ready
      : venue === "limitless"
        ? limitless.data?.connected === true
        : false
  return { takesLive, ready }
}

export function oddsOf(output: unknown): OddsAnswer | null {
  const o = output as Answer
  return o?.shown && (typeof o.venue === "string" || Array.isArray(o.venues)) && Array.isArray(o.events)
    ? (o as unknown as OddsAnswer)
    : null
}

export function predictionMarketOf(output: unknown): PredictionMarketAnswer | null {
  const o = output as Answer
  const market = o?.market as Partial<PredictionMarket> | undefined
  return o?.shown && typeof o.venue === "string" && Array.isArray(market?.outcomes) && Array.isArray(o.history)
    ? (o as unknown as PredictionMarketAnswer)
    : null
}

export function betOf(output: unknown): BetAnswer | null {
  const o = output as Answer
  const position = o?.position as Partial<PredictionPosition> | undefined
  return typeof o?.paper === "boolean" &&
    typeof o.venue === "string" &&
    typeof position?.outcome === "string" &&
    typeof position.question === "string"
    ? (o as unknown as BetAnswer)
    : null
}

export function positionsOf(output: unknown): PositionsAnswer | null {
  const o = output as Answer
  return (typeof o?.venue === "string" || Array.isArray(o?.venues)) && Array.isArray(o?.open) && Array.isArray(o?.closed)
    ? (o as unknown as PositionsAnswer)
    : null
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
export const money = (n: number) => usdFormat.format(n)
const signedMoney = (n: number) => `${n > 0 ? "+" : ""}${money(n)}`
const compactUsd = (n: number) =>
  `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`
export const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null
export const cents = (price: number) => `${Number((price * 100).toFixed(1))}¢`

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

/** Practice (pretend dollars) or live (real money): said on every bet. */
export function ModeBadge({ paper }: { paper: boolean }) {
  return paper ? (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-(--g-st-researching-soft) px-2 text-[11px] font-medium text-(--g-st-researching-text)">
      <FlaskConicalIcon className="size-3" />
      Practice
    </span>
  ) : (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-(--g-st-done-soft) px-2 text-[11px] font-medium text-(--g-st-done-text)">
      <CircleDollarSignIcon className="size-3" />
      Live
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

/** What a share pays back per dollar if it wins: 0.6 → "1.67x". */
const multiple = (price: number) => (price <= 0 || price >= 1 ? "—" : price < 0.01 ? "100x+" : `${(1 / price).toFixed(2)}x`)

/** The card a bet is placed from: the saved reply and its tool call (the backend reads the market from it). */
export interface CardRef {
  messageId: string
  toolCallId: string
}

/** An outcome picked on a card: its market and name. */
interface Picked {
  marketId: string
  outcome: string
}

// ---- Polymarket's look: a game's team colours, green Yes, red No ----

const YES = "#27AE60"
const NO = "#E64C4C"
/** Named outcomes without a team colour, in turn. */
const PALETTE = ["#2D6CDF", "#D6453D", "#1E9E62", "#E08A1E", "#8656E0", "#14A0A0"]

interface Look {
  color: string
  logo: string | null
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** Two colours a glance can't tell apart. */
const alike = (a: string, b: string) => {
  const [x, y] = [rgb(a), rgb(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 90
}

/** A game's team's colour: its own, unless the team before it has nearly the same one (then the palette's). */
function teamColor(teams: PredictionTeam[], i: number): string {
  const own = teams[i].color ?? PALETTE[i % PALETTE.length]
  const before = teams.slice(0, i).map((t, j) => teamColor(teams, j))
  return before.some((c) => alike(c, own)) ? (PALETTE.find((p) => !before.some((c) => alike(c, p))) ?? own) : own
}

/** An outcome's colour (and a team's logo): its team's, green for Yes (and Up), red for No (and Down), else the palette. */
function lookOf(name: string, index: number, teams: PredictionTeam[] = []): Look {
  const n = name.trim().toLowerCase()
  const t = teams.findIndex((t) => t.name.toLowerCase() === n || t.alias?.toLowerCase() === n)
  if (t >= 0) return { color: teamColor(teams, t), logo: teams[t].logo }
  if (n === "yes" || n === "up") return { color: YES, logo: null }
  if (n === "no" || n === "down") return { color: NO, logo: null }
  return { color: PALETTE[index % PALETTE.length], logo: null }
}

/** Dark or light text, whichever reads on that colour. */
function inkOn(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => v / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62 ? "#14161a" : "#ffffff"
}

/** A side's logo, or its colour as a dot. */
function Mark({ look, size = "size-6" }: { look: Look; size?: string }) {
  return look.logo ? (
    // eslint-disable-next-line @next/next/no-img-element -- Polymarket's own team images, any size
    <img src={look.logo} alt="" loading="lazy" className={cn(size, "shrink-0 rounded-full object-cover ring-1 ring-border/60")} />
  ) : (
    <span className={cn(size, "flex shrink-0 items-center justify-center")} aria-hidden>
      <span className="size-2.5 rounded-full" style={{ backgroundColor: look.color }} />
    </span>
  )
}

export const PRESS =
  "outline-hidden transition-[filter,transform,box-shadow] duration-150 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.97]"

/**
 * An outcome's line, like Polymarket's: its logo or colour, its name over a
 * bar filled to its chance in its colour, what a dollar pays back if it
 * wins, and its chance as a button in its colour that opens a bet on it
 * (just the number once closed, or with no card to bet from).
 */
function OutcomeRow({
  name,
  price,
  look,
  selected = false,
  onPick,
}: {
  name: string
  price: number
  look: Look
  selected?: boolean
  onPick?: () => void
}) {
  const pill = "flex h-10 w-[4.75rem] shrink-0 items-center justify-center rounded-(--g-r-lg) text-[14px] font-semibold tabular-nums shadow-xs"
  const style = { backgroundColor: look.color, color: inkOn(look.color) }
  return (
    <div className="flex items-center gap-3">
      <Mark look={look} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-[14px] leading-5 font-medium text-g-1">{name}</span>
        <span className="h-[3px] w-full overflow-hidden rounded-full bg-foreground/[0.06]">
          <span
            className="block h-full rounded-full"
            style={{ width: `${Math.max(0, Math.min(1, price)) * 100}%`, backgroundColor: look.color }}
          />
        </span>
      </div>
      <span className="w-12 shrink-0 text-right text-[13px] text-g-3 tabular-nums" title="What $1 pays back if it wins">
        {multiple(price)}
      </span>
      {onPick ? (
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`Bet on ${name}, ${chanceText(price)}`}
          onClick={onPick}
          style={style}
          className={cn(pill, PRESS, selected && "ring-2 ring-foreground/70 ring-offset-2 ring-offset-background")}
        >
          {chanceText(price)}
        </button>
      ) : (
        <span className={pill} style={style}>
          {chanceText(price)}
        </span>
      )}
    </div>
  )
}

/** One of several markets in an event (a candidate, a date…): its label, its chance, and Yes and No to bet on. */
function ChoiceRow({
  market,
  picked,
  onPick,
}: {
  market: PredictionMarket
  picked: Picked | null
  onPick?: (pick: Picked) => void
}) {
  const [yes, no] = market.outcomes
  if (!yes) return null
  const side = (o: PredictionOutcome | undefined, color: string) => {
    if (!o) return null
    const on = picked?.marketId === market.id && picked.outcome === o.name
    const soft = { backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }
    const solid = { backgroundColor: color, color: inkOn(color) }
    const body = (
      <>
        {o.name} <span className="tabular-nums">{cents(o.price)}</span>
      </>
    )
    const cls = "flex h-8 min-w-[4.75rem] items-center justify-center gap-1 rounded-(--g-r-ctl) px-2.5 text-[12.5px] font-semibold"
    return onPick && !market.closed ? (
      <button
        type="button"
        aria-pressed={on}
        aria-label={`Bet ${o.name} on ${market.label ?? market.question}, ${chanceText(o.price)}`}
        onClick={() => onPick({ marketId: market.id, outcome: o.name })}
        style={on ? solid : soft}
        className={cn(cls, PRESS)}
      >
        {body}
      </button>
    ) : (
      <span className={cls} style={soft}>
        {body}
      </span>
    )
  }
  return (
    <div className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium text-g-1">{market.label ?? market.question}</span>
      <span className="w-12 shrink-0 text-right text-[14px] font-semibold text-g-1 tabular-nums">{chanceText(yes.price)}</span>
      <span className="flex shrink-0 gap-1.5">
        {side(yes, YES)}
        {side(no, NO)}
      </span>
    </div>
  )
}

/** A market's outcomes: a row each (a game's sides, Yes and No…), or, as one of several in an event, its Yes and No. */
function MarketOutcomes({
  market,
  many,
  teams,
  picked,
  onPick,
}: {
  market: PredictionMarket
  many: boolean
  teams?: PredictionTeam[]
  picked: Picked | null
  onPick?: (pick: Picked) => void
}) {
  if (many) return <ChoiceRow market={market} picked={picked} onPick={onPick} />
  const open = !market.closed && onPick
  return (
    <div className="flex flex-col gap-2.5">
      {market.outcomes.map((o, i) => (
        <OutcomeRow
          key={o.name}
          name={o.name}
          price={o.price}
          look={lookOf(o.name, i, teams)}
          selected={picked?.marketId === market.id && picked.outcome === o.name}
          onPick={open ? () => onPick({ marketId: market.id, outcome: o.name }) : undefined}
        />
      ))}
    </div>
  )
}

// ---- The bet: amount, what it risks and could pay, the signals, and paper or live ----

export const AMOUNTS = [5, 10, 25, 50]
export const AMOUNT = /^\d{1,5}(\.\d{1,2})?$/

type Tone = "good" | "bad" | "warn" | "plain"

/** What the numbers say about this bet, in words: worked out here from the market, not a prediction. */
function signalsOf(market: PredictionMarket, outcome: string, price: number, usd: number, endDate: string | null) {
  const out: { tone: Tone; text: string }[] = []
  const pct = chanceText(price)
  if (price >= 0.95) out.push({ tone: "warn", text: `Near-certain at ${pct}: pays only ${multiple(price)}, so a surprise costs far more than a win earns` })
  else if (price >= 0.65) out.push({ tone: "plain", text: `Favourite: the market gives it ${pct}` })
  else if (price >= 0.4) out.push({ tone: "plain", text: `Toss-up: the market gives it ${pct}` })
  else if (price >= 0.1) out.push({ tone: "plain", text: `Underdog at ${pct}: pays ${multiple(price)} if it wins` })
  else out.push({ tone: "warn", text: `Long shot at ${pct}: pays ${multiple(price)}, but loses most of the time` })

  // The day's move is the first outcome's; the other side of a two-way market moves the opposite way.
  const first = market.outcomes[0]?.name === outcome
  const move = market.dayChange === null ? null : (first ? 1 : market.outcomes.length === 2 ? -1 : 0) * market.dayChange
  if (move !== null && Math.abs(move) >= 0.02) {
    const pts = Number(Math.abs(move * 100).toFixed(1))
    out.push(move > 0 ? { tone: "good", text: `Up ${pts} pts today: traders are warming to it` } : { tone: "bad", text: `Down ${pts} pts today: traders are cooling on it` })
  }

  if (market.liquidityUsd > 0 && usd > 0) {
    const share = usd / market.liquidityUsd
    if (share > 0.05)
      out.push({
        tone: "warn",
        text: `Thin market: ${money(usd)} is ${Math.round(share * 100)}% of its ${compactUsd(market.liquidityUsd)} liquidity, so it fills at worse prices`,
      })
    else out.push({ tone: "good", text: `Deep enough: ${compactUsd(market.liquidityUsd)} of liquidity` })
  }

  const end = endDate ?? market.endDate
  if (end) {
    const hours = (new Date(end).getTime() - Date.now()) / 3_600_000
    if (hours > 0 && hours < 48) out.push({ tone: "plain", text: `Decided in about ${Math.max(1, Math.round(hours))} hour${Math.round(hours) === 1 ? "" : "s"}` })
    else if (hours > 24 * 60) out.push({ tone: "warn", text: `Decided by ${dateText(end)}: the money is tied up until then (or sold early)` })
  }
  return out
}

const TONE: Record<Tone, string> = {
  good: "bg-(--g-st-done)",
  bad: "bg-(--g-danger)",
  warn: "bg-(--g-st-needs)",
  plain: "bg-foreground/35",
}

/** What the bet risks and could make, as a red and green bar, then what happens, the signals, and asking the agent. */
function BetCheck({
  market,
  outcome,
  price,
  usd,
  endDate,
  venueName,
}: {
  market: PredictionMarket
  outcome: string
  price: number
  usd: number
  endDate: string | null
  venueName: string
}) {
  const sender = useChatSender()
  const [asked, setAsked] = React.useState(false)
  const payout = price > 0 ? usd / price : 0
  const profit = payout - usd
  const riskShare = (usd / (usd + profit || 1)) * 100
  const end = endDate ?? market.endDate
  const signals = signalsOf(market, outcome, price, usd, endDate)
  const ask = async () => {
    if (!sender) return
    const ok = await sender.send(
      `Analyze this bet before I place it: ${money(usd)} on "${outcome}" in "${market.question}" (${venueName} market ${market.id}), at about ${chanceText(price)}. Look at how its odds have moved and its order book, then tell me the risks and what you make of the price. Don't place it.`,
    )
    if (ok) setAsked(true)
  }
  return (
    <div className="flex flex-col gap-3 rounded-(--g-r-lg) bg-background p-3 ring-1 ring-border/60">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-[12.5px] text-g-3 tabular-nums">
          <span>
            Risks <span className="font-semibold text-(--g-danger)">{money(usd)}</span>
          </span>
          <span>{multiple(price)} payout</span>
          <span>
            Could make <span className="font-semibold text-(--g-st-done-text)">{money(profit)}</span>
          </span>
        </div>
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
          <span className="rounded-l-full bg-(--g-danger)" style={{ width: `${riskShare}%` }} />
          <span className="flex-1 rounded-r-full bg-(--g-st-done)" />
        </div>
      </div>
      <p className="text-[12.5px] leading-[18px] text-g-2">
        If <span className="font-medium text-g-1">{outcome}</span> wins{end ? ` (decided by ${dateText(end)})` : ""}, each of
        your about {Number(payout.toFixed(2))} shares pays $1: about {money(payout)} back. If not, the {money(usd)} is lost.
        You can sell it before then at what buyers pay; a decided bet settles on its own.
      </p>
      <ul className="flex flex-col gap-1">
        {signals.map((s) => (
          <li key={s.text} className="flex items-start gap-2 text-[12.5px] leading-[18px] text-g-2">
            <span className={cn("mt-[6px] size-1.5 shrink-0 rounded-full", TONE[s.tone])} aria-hidden />
            {s.text}
          </li>
        ))}
      </ul>
      {sender && (
        <div className="flex items-center gap-2 border-t border-border/60 pt-2.5">
          {asked ? (
            <span className="flex items-center gap-1.5 text-[12.5px] text-g-2">
              <AgentAvatar name={sender.agentName} avatar={sender.agentAvatar} className="size-4" />
              Asked {sender.agentName}: the analysis is coming in the chat
            </span>
          ) : (
            <>
              <span className="min-w-0 flex-1 text-[12px] text-g-3">
                Odds are what traders pay, not facts. Want a second look first?
              </span>
              <Button type="button" size="xs" variant="secondary" onClick={() => void ask()}>
                <AgentAvatar name={sender.agentName} avatar={sender.agentAvatar} className="size-4" />
                Ask {sender.agentName}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * A bet on the outcome picked, inside the card: the outcome (switchable),
 * how much, the bet check, and Paper or Live. Placing it is the approval;
 * it fills at the real order book, so the numbers are estimates at the
 * price shown. Live needs a venue that takes live bets, the user's own
 * account on it (Polymarket's), and a second tap.
 */
function BetTicket({
  card,
  venue,
  venueName,
  market,
  outcome,
  teams,
  endDate,
  onOutcome,
  onClose,
}: {
  card: CardRef
  venue: string
  venueName: string
  market: PredictionMarket
  outcome: string
  teams?: PredictionTeam[]
  endDate: string | null
  onOutcome: (outcome: string) => void
  onClose: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const fade = useAnimation("fade")
  const [amount, setAmount] = React.useState("10")
  const [confirmLive, setConfirmLive] = React.useState(false)
  const [needsAccount, setNeedsAccount] = React.useState(false)
  // Live bets: where the venue takes them, from the user's own account there.
  const { takesLive, ready: canLive } = useLiveVenue(venue)
  const place = useMutation(
    trpc.predictions.bet.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.predictions.positions.queryFilter())
        await queryClient.invalidateQueries(trpc.polymarket.account.queryFilter())
        await queryClient.invalidateQueries(trpc.limitless.account.queryFilter())
      },
    }),
  )
  const price = market.outcomes.find((o) => o.name === outcome)?.price ?? 0
  const usd = AMOUNT.test(amount) ? Number(amount) : 0
  const valid = usd >= 1 && usd <= 10_000
  const id = React.useId()
  const go = (paper: boolean) => {
    if (valid && !place.isPending) place.mutate({ ...card, marketId: market.id, outcome, amountUsd: usd, paper })
  }
  const live = () => {
    if (!canLive) return setNeedsAccount(true)
    if (!confirmLive) return setConfirmLive(true)
    setConfirmLive(false)
    go(false)
  }

  if (place.data) {
    const { fill, position } = place.data
    return (
      <div {...fade} className="flex flex-col gap-2 rounded-(--g-r-lg) bg-foreground/[0.03] p-3 ring-1 ring-border/60">
        <div className="flex items-start gap-2 text-[13px] text-g-1">
          <DrawnCheck />
          <span className="min-w-0 flex-1">
            {place.data.paper ? "Practice bet" : "Live bet"} {place.data.addedTo ? "added" : "placed"}: {money(fill.usd)} on{" "}
            <span className="font-medium">{position.outcome}</span>, {Number(fill.shares.toFixed(2))} shares at{" "}
            {cents(fill.avgPrice)}. Pays {money(fill.shares)} if it wins.
            {fill.partial && " The book ran out before the whole amount filled."}
          </span>
        </div>
        <div className="flex items-center gap-2 pl-7">
          <ModeBadge paper={place.data.paper} />
          <span className="ml-auto flex items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => place.reset()}>
              Bet again
            </Button>
            <PanelLink kind="bets" href="/apps/prediction_bets">
              View bets
            </PanelLink>
          </span>
        </div>
      </div>
    )
  }

  return (
    <form
      {...fade}
      className="flex flex-col gap-3 rounded-(--g-r-lg) bg-foreground/[0.03] p-3 ring-1 ring-border/60"
      onSubmit={(e) => {
        e.preventDefault()
        go(true)
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-[12.5px] leading-[18px] text-g-2">{market.question}</span>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="-mt-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      {market.outcomes.length > 1 && (
        <div role="radiogroup" aria-label="Outcome" className="flex gap-1.5">
          {market.outcomes.map((o, i) => {
            const on = o.name === outcome
            const look = lookOf(o.name, i, teams)
            return (
              <button
                key={o.name}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onOutcome(o.name)}
                style={on ? { backgroundColor: look.color, color: inkOn(look.color) } : undefined}
                className={cn(
                  "flex h-10 min-w-0 flex-1 items-center justify-center gap-2 truncate rounded-(--g-r-lg) px-3 text-[13.5px] font-semibold",
                  PRESS,
                  !on && "bg-foreground/[0.05] text-g-2 ring-1 ring-border/60 hover:text-g-1",
                )}
              >
                <span className="truncate">{o.name}</span>
                <span className={cn("tabular-nums", on ? "opacity-85" : "text-g-4")}>{cents(o.price)}</span>
              </button>
            )
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <label
          htmlFor={`${id}-amount`}
          className={cn(
            "flex h-9 w-28 items-center gap-1 rounded-(--g-r-lg) bg-background px-2.5 ring-1 ring-border/70 focus-within:ring-ring/60",
            amount && !valid && "ring-(--g-danger)/60",
          )}
        >
          <span className="text-[14px] text-g-3">$</span>
          <input
            id={`${id}-amount`}
            inputMode="decimal"
            aria-label="Amount in dollars"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value.replace(/[^\d.]/g, ""))
              setConfirmLive(false)
            }}
            className="w-full min-w-0 bg-transparent text-[14px] font-medium text-g-1 tabular-nums outline-hidden"
          />
        </label>
        {AMOUNTS.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => {
              setAmount(String(a))
              setConfirmLive(false)
            }}
            className={cn(
              "h-8 rounded-full px-2.5 text-[12.5px] tabular-nums outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
              usd === a ? "bg-(--g-accent-soft) text-(--g-accent-text)" : "bg-foreground/[0.05] text-g-2 hover:bg-foreground/[0.08]",
            )}
          >
            ${a}
          </button>
        ))}
      </div>
      {valid && price > 0 && price < 1 ? (
        <BetCheck market={market} outcome={outcome} price={price} usd={usd} endDate={endDate} venueName={venueName} />
      ) : (
        <p className="text-[12.5px] text-g-3">From $1 to $10,000.</p>
      )}
      {!takesLive && <p className="text-[12.5px] text-g-3">Live bets on {venueName} are coming; practice bets work now.</p>}
      {takesLive && needsAccount && !canLive && (
        <p className="text-[12.5px] text-g-2">
          Live bets use your own {venueName} account.{" "}
          <Link href={`/apps/${venue}`} className="text-primary hover:underline">
            Set it up in Apps → {venueName}
          </Link>
          ; practice bets work now.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {confirmLive && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmLive(false)}>
            Back
          </Button>
        )}
        <PracticeButton type="submit" disabled={!valid || place.isPending} busy={place.isPending && place.variables?.paper}>
          Practice bet{valid ? ` ${money(usd)}` : ""}
        </PracticeButton>
        {takesLive && (
          <LiveButton
            type="button"
            disabled={!valid || place.isPending}
            onClick={live}
            busy={place.isPending && !!place.variables && !place.variables.paper}
          >
            {confirmLive ? `Confirm live bet ${money(usd)}` : `Place live bet${valid ? ` ${money(usd)}` : ""}`}
          </LiveButton>
        )}
      </div>
      {place.error && (
        <p role="alert" className="text-[12px] text-(--g-danger)">
          {errorInfo(place.error).message}
        </p>
      )}
    </form>
  )
}

const MARKETS_SHOWN = 5

const CATEGORY_WORDS: Record<string, string> = {
  sports: "sports",
  crypto: "crypto",
  politics: "politics",
  tech: "tech",
  commodities: "commodities",
  weather: "weather",
}

export function OddsCard({ odds, card }: { odds: OddsAnswer; card?: CardRef }) {
  const [picked, setPicked] = React.useState<Picked | null>(null)
  const pick = (p: Picked) =>
    setPicked((now) => (now?.marketId === p.marketId && now.outcome === p.outcome ? null : p))
  const venueName = odds.venueName ?? (odds.venues ? "Prediction markets" : "Polymarket")
  const several = !odds.venue && !!odds.venues
  const title = odds.opportunities
    ? `${venueName} · worth a look today${odds.category ? `, ${CATEGORY_WORDS[odds.category] ?? odds.category}` : ""}`
    : odds.query
    ? `${venueName} · ${odds.query}`
    : odds.category
      ? `${venueName} · ${CATEGORY_WORDS[odds.category] ?? odds.category}, most traded today`
      : `${venueName} · most traded today`
  return (
    <Panel
      venue={odds.venue ?? "prediction_bets"}
      title={title}
      footer={
        <>
          <span>{card ? "Tap a chance to bet on it" : "Odds are what traders pay, not facts"}</span>
          <PanelLink kind="bets" href="/apps/prediction_bets">
            Bets
          </PanelLink>
        </>
      }
    >
      {odds.events.length === 0 ? (
        <p className="px-4 py-5 text-[13px] text-g-3">No open markets found{odds.query ? ` for “${odds.query}”` : ""}.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {odds.events.map((event) => {
            const venue = event.venue ?? odds.venue ?? "polymarket"
            const eventVenueName = event.venueName ?? odds.venueName ?? "Polymarket"
            // A game: who wins it, both sides (its other markets on its venue).
            const game = event.markets[0]?.kind === "moneyline"
            const many = !game && event.markets.length > 1
            const shown = game ? event.markets.slice(0, 1) : event.markets.slice(0, MARKETS_SHOWN)
            const total = event.marketCount ?? event.markets.length
            const pickedMarket = picked ? shown.find((m) => m.id === picked.marketId) : undefined
            return (
              <li key={event.id} className="flex flex-col gap-3 px-4 py-3.5">
                <div className="flex flex-col gap-0.5">
                  <a
                    href={event.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 text-[14.5px] leading-5 font-medium text-g-1 hover:underline"
                  >
                    {event.title}
                  </a>
                  <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-g-3 tabular-nums">
                    {several && (
                      <span className="flex items-center gap-1">
                        <AppMark appKey={venue} className="size-3 shrink-0" />
                        {eventVenueName}
                      </span>
                    )}
                    {event.endDate && <span>Decided by {dateText(event.endDate)}</span>}
                    {event.volume24hUsd > 0 && <span>{compactUsd(event.volume24hUsd)} traded today</span>}
                    <span>{compactUsd(event.volumeUsd)} in all</span>
                  </span>
                  {event.why && event.why.length > 0 && (
                    <ul className="mt-1.5 flex flex-col gap-1">
                      {event.why.map((w) => (
                        <li key={w} className="flex items-start gap-2 text-[12.5px] leading-[18px] text-g-2">
                          <span className="mt-[6px] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                          {w}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex flex-col gap-2.5">
                  {shown.map((m) => (
                    <MarketOutcomes
                      key={m.id}
                      market={m}
                      many={many}
                      teams={event.teams}
                      picked={picked}
                      onPick={card ? pick : undefined}
                    />
                  ))}
                </div>
                {card && pickedMarket && picked && (
                  <BetTicket
                    key={pickedMarket.id}
                    card={card}
                    venue={venue}
                    venueName={eventVenueName}
                    market={pickedMarket}
                    outcome={picked.outcome}
                    teams={event.teams}
                    endDate={event.endDate}
                    onOutcome={(outcome) => setPicked({ marketId: pickedMarket.id, outcome })}
                    onClose={() => setPicked(null)}
                  />
                )}
                {total > shown.length && (
                  <a
                    href={event.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 self-start rounded-full bg-foreground/[0.04] px-2.5 py-1 text-[12px] text-g-3 ring-1 ring-border/60 transition-colors hover:text-g-1"
                  >
                    {total} markets
                    <ArrowUpRightIcon className="size-3" />
                  </a>
                )}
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

export function PredictionMarketCard({ answer, card }: { answer: PredictionMarketAnswer; card?: CardRef }) {
  const { market, history } = answer
  const [picked, setPicked] = React.useState<Picked | null>(null)
  const first = history[0]?.price
  const last = history.at(-1)?.price
  const move = first !== undefined && last !== undefined ? last - first : null
  return (
    <Panel
      venue={answer.venue ?? "polymarket"}
      title={answer.venueName ?? "Polymarket"}
      aside={market.closed ? <span>{market.winner ? `Decided: ${market.winner}` : "Trading stopped"}</span> : undefined}
      footer={
        <>
          <span className="tabular-nums">
            {compactUsd(market.volumeUsd)} traded{market.endDate ? ` · decided by ${dateText(market.endDate)}` : ""}
          </span>
          <ExternalLink href={answer.url}>{answer.venueName ?? "Polymarket"}</ExternalLink>
        </>
      }
    >
      <div className="flex flex-col gap-3 px-4 py-3.5">
        <p className="text-[14px] leading-5 font-medium text-g-1">{market.question}</p>
        <MarketOutcomes
          market={market}
          many={false}
          picked={picked}
          onPick={
            card
              ? (p) => setPicked((now) => (now?.outcome === p.outcome ? null : p))
              : undefined
          }
        />
        {card && picked && (
          <BetTicket
            card={card}
            venue={answer.venue ?? "polymarket"}
            venueName={answer.venueName ?? "Polymarket"}
            market={market}
            outcome={picked.outcome}
            endDate={market.endDate}
            onOutcome={(outcome) => setPicked({ marketId: market.id, outcome })}
            onClose={() => setPicked(null)}
          />
        )}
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

/** An outcome as a chip in its colour (green Yes, red No…), with its price now while open. */
function OutcomeChip({ name, price }: { name: string; price?: number | null }) {
  const { color } = lookOf(name, [...name].reduce((n, c) => n + c.charCodeAt(0), 0))
  return (
    <span
      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-(--g-r-2xs) px-2 text-[12px] font-semibold tabular-nums"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
    >
      {name}
      {typeof price === "number" && <span className="font-medium opacity-80">{cents(price)}</span>}
    </span>
  )
}

/** How a closed position ended, as a chip: won (green), lost (red), a split (paid part), or sold. */
function EndChip({ p }: { p: PredictionPosition }) {
  const pay = p.exitPrice ?? 0
  const [label, color] =
    p.status !== "resolved"
      ? ["Sold", "#8A8F98"]
      : pay >= 0.999
        ? ["Won", YES]
        : pay <= 0
          ? ["Lost", NO]
          : [`Split · paid ${cents(pay)}`, "#E08A1E"]
  return (
    <span
      className="inline-flex h-6 shrink-0 items-center rounded-(--g-r-2xs) px-2 text-[12px] font-semibold"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
    >
      {label}
    </span>
  )
}

function Stat({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate text-[11px] text-g-4">{label}</dt>
      <dd className={cn("truncate text-[13px] font-medium text-g-1 tabular-nums", className)}>{children}</dd>
    </div>
  )
}

/** A position's numbers, like a portfolio's: its price in and now, shares, cost, worth now (or what it ended at), and what it pays if it wins. */
function PositionStats({ p }: { p: PredictionPosition }) {
  const open = p.status === "open"
  const now = open ? p.price : p.exitPrice
  const up = now !== null && now > p.avgPrice
  const down = now !== null && now < p.avgPrice
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-(--g-r-lg) bg-foreground/[0.03] px-3 py-2.5 sm:grid-cols-4">
      <Stat label={open ? "Avg → now" : "Avg → end"}>
        {cents(p.avgPrice)}{" "}
        <span className={cn(up ? "text-(--g-st-done-text)" : down ? "text-(--g-danger)" : "text-g-3")}>
          → {now === null ? "—" : cents(now)}
        </span>
      </Stat>
      <Stat label="Shares">{Number(p.shares.toFixed(2))}</Stat>
      <Stat label="Cost">{money(p.costUsd)}</Stat>
      {open ? (
        <Stat label="To win" className="text-(--g-st-done-text)">
          {money(p.shares)}
        </Stat>
      ) : (
        <Stat label={p.status === "sold" ? "Sold for" : "Paid out"}>
          {money(p.proceedsUsd ?? (p.status === "sold" ? 0 : p.shares * (p.exitPrice ?? 0)))}
        </Stat>
      )}
    </dl>
  )
}

/** The result in money and as a share of the cost: "-$0.14 (-1.4%)". */
function Result({ p }: { p: PredictionPosition }) {
  const pct = p.pnlUsd === null || !p.costUsd ? null : (p.pnlUsd / p.costUsd) * 100
  return (
    <span className="flex shrink-0 flex-col items-end">
      <Pnl value={p.pnlUsd} className="text-[14px] font-semibold" />
      <span className="text-[11.5px] text-g-4 tabular-nums">
        {p.status === "open" && p.valueUsd !== null ? `worth ${money(p.valueUsd)}` : ""}
        {pct !== null && ` ${pct > 0 ? "+" : ""}${Number(pct.toFixed(1))}%`}
      </span>
    </span>
  )
}

function useSell() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return useMutation(
    trpc.predictions.sell.mutationOptions({
      onSettled: async () => {
        await queryClient.invalidateQueries(trpc.predictions.positions.queryFilter())
        await queryClient.invalidateQueries(trpc.polymarket.account.queryFilter())
      },
    }),
  )
}

/**
 * A position as a row, like a prediction market's portfolio: the outcome
 * in its colour and the question, paper or live, the result, its numbers,
 * and selling it while open (a second tap sells, in red).
 */
export function PredictionPositionRow({ position: p }: { position: PredictionPosition }) {
  const sell = useSell()
  const [confirm, setConfirm] = React.useState(false)
  const error = sell.error ? errorInfo(sell.error).message : null
  const shown = sell.data?.position ?? p
  const open = shown.status === "open"
  return (
    <li className="flex flex-col gap-2.5 px-4 py-3.5">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <OutcomeChip name={shown.outcome} price={open ? shown.price : undefined} />
            {!open && <EndChip p={shown} />}
            <ModeBadge paper={shown.paper} />
            {shown.venueName && (
              <span className="flex items-center gap-1 text-[12px] text-g-3">
                <AppMark appKey={shown.venue} className="size-3 shrink-0" />
                {shown.venueName}
              </span>
            )}
          </div>
          <a href={shown.url} target="_blank" rel="noreferrer" className="min-w-0 text-[14px] leading-5 font-medium text-g-1 hover:underline">
            {shown.question}
          </a>
        </div>
        <Result p={shown} />
      </div>
      <PositionStats p={shown} />
      {open && (
        <div className="flex items-center justify-end gap-1.5">
          {confirm && !sell.isPending && (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              Keep
            </Button>
          )}
          <button
            type="button"
            disabled={sell.isPending}
            onClick={() => (confirm ? sell.mutate({ id: p.id }) : setConfirm(true))}
            style={confirm ? { backgroundColor: NO, color: "#fff", borderColor: NO } : undefined}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-(--g-r-ctl) border border-border px-3.5 text-[13px] font-semibold text-g-1 disabled:opacity-60",
              PRESS,
              !confirm && "hover:border-(--g-danger)/60 hover:text-(--g-danger)",
            )}
          >
            {sell.isPending && <Spinner className="size-3.5" />}
            {confirm
              ? `Sell${shown.valueUsd !== null ? ` for about ${money(shown.valueUsd)}` : ""}`
              : "Sell"}
          </button>
        </div>
      )}
      {error && <p className="text-[12px] text-(--g-danger)">{error}</p>}
    </li>
  )
}

/** A bet's state as a pill, in the strategies' tones: open, won, lost, a split, or sold. */
function BetStatus({ p }: { p: PredictionPosition }) {
  const pay = p.exitPrice ?? 0
  const [label, tone] =
    p.status === "open"
      ? ["Open", "ready"]
      : p.status !== "resolved"
        ? ["Sold", "paused"]
        : pay >= 0.999
          ? ["Won", "done"]
          : pay <= 0
            ? ["Lost", "needs"]
            : ["Split", "working"]
  return (
    <span
      className="inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full px-2 t-caption"
      style={{ background: `var(--g-st-${tone}-soft)`, color: `var(--g-st-${tone}-text)` }}
    >
      <span className="size-1.5 rounded-full" style={{ background: `var(--g-st-${tone})` }} />
      {label}
    </span>
  )
}

/**
 * A bet as a flat row, like a strategy's (the side panel, Apps → Bets):
 * the question, paper or live, its state; the outcome and its price in and
 * now; the result; and selling it while open (a second tap sells, in red).
 */
export function BetRow({ position: p, agentName }: { position: PredictionPosition; agentName?: string }) {
  const sell = useSell()
  const [confirm, setConfirm] = React.useState(false)
  const error = sell.error ? errorInfo(sell.error).message : null
  const shown = sell.data?.position ?? p
  const open = shown.status === "open"
  const now = open ? shown.price : shown.exitPrice
  const pct = shown.pnlUsd === null || !shown.costUsd ? null : (shown.pnlUsd / shown.costUsd) * 100
  const { color } = lookOf(shown.outcome, [...shown.outcome].reduce((n, c) => n + c.charCodeAt(0), 0))
  const after = open
    ? [shown.valueUsd !== null ? `worth ${money(shown.valueUsd)}` : null, `to win ${money(shown.shares)}`]
    : [
        `${shown.status === "sold" ? "sold for" : "paid out"} ${money(
          shown.proceedsUsd ?? (shown.status === "sold" ? 0 : shown.shares * (shown.exitPrice ?? 0)),
        )}`,
      ]
  return (
    <li className="flex flex-col gap-2 px-2 py-3">
      <div className="flex items-center gap-3">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-(--g-r-ctl) bg-foreground/[0.05]"
          style={{ color }}
        >
          <TicketIcon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <a
              href={shown.url}
              target="_blank"
              rel="noreferrer"
              title={shown.question}
              className="truncate t-name text-g-1 hover:underline"
            >
              {shown.question}
            </a>
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 t-caption",
                shown.paper ? "bg-foreground/[0.06] text-g-3" : "bg-(--g-accent-soft) text-(--g-accent-text)",
              )}
            >
              {shown.paper ? "Paper" : "Live"}
            </span>
            <BetStatus p={shown} />
          </span>
          <span className="truncate t-caption text-g-3 tabular-nums">
            <span className="font-semibold" style={{ color }}>
              {shown.outcome}
            </span>
            {` · ${cents(shown.avgPrice)} → ${now === null ? "—" : cents(now)} · ${money(shown.costUsd)} in`}
          </span>
          <span className="truncate t-caption text-g-4 tabular-nums">
            <Pnl value={shown.pnlUsd} />
            {pct !== null && ` (${pct > 0 ? "+" : ""}${Number(pct.toFixed(1))}%)`}
            {[...after, agentName, shown.venueName].filter(Boolean).map((part) => ` · ${part}`)}
          </span>
        </span>
        {open && !confirm && (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="flex h-6 shrink-0 items-center gap-1 rounded-(--g-r-ctl) border px-2.5 t-caption outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60 border-(--g-danger)/70 text-(--g-danger) hover:bg-(--g-danger-soft)"
          >
            Sell
          </button>
        )}
      </div>
      {open && confirm && (
        <div className="flex items-center justify-end gap-1.5">
          {!sell.isPending && (
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className="flex h-6 shrink-0 items-center gap-1 rounded-(--g-r-ctl) border px-2.5 t-caption outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60 border-border text-g-2 hover:bg-foreground/[0.05] hover:text-g-1"
            >
              Keep
            </button>
          )}
          <button
            type="button"
            disabled={sell.isPending}
            onClick={() => sell.mutate({ id: p.id })}
            className="flex h-6 shrink-0 items-center gap-1 rounded-(--g-r-ctl) border px-2.5 t-caption outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60 border-(--g-danger) bg-(--g-danger) text-white hover:opacity-90"
          >
            {sell.isPending && <Spinner className="size-3" />}
            {`Sell${shown.valueUsd !== null ? ` for about ${money(shown.valueUsd)}` : ""}`}
          </button>
        </div>
      )}
      {error && <p className="pl-11 text-[12px] text-(--g-danger)">{error}</p>}
    </li>
  )
}

export function BetCard({ bet }: { bet: BetAnswer }) {
  const p = bet.position
  const kind = bet.paper ? "Practice bet" : "Live bet"
  const title =
    p.status === "open"
      ? bet.addedTo
        ? `Added to a ${kind.toLowerCase()}`
        : `${kind} placed`
      : p.status === "sold"
        ? `${kind} sold`
        : `${kind} decided`
  return (
    <Panel
      venue={bet.venue}
      title={title}
      aside={<ModeBadge paper={bet.paper} />}
      footer={
        <>
          <span>{bet.paper ? "No money moved" : `Paid from your ${bet.venueName ?? "Polymarket"} account`}</span>
          <AutomateButton what={`this ${bet.paper ? "paper " : ""}bet on “${p.question}”`} />
          <PanelLink kind="bets" href="/apps/prediction_bets">
            All bets
          </PanelLink>
        </>
      }
    >
      <div className="flex flex-col gap-2.5 px-4 py-3.5">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <OutcomeChip name={p.outcome} price={p.status === "open" ? p.price : undefined} />
              {p.status !== "open" && <EndChip p={p} />}
            </div>
            <a href={p.url} target="_blank" rel="noreferrer" className="text-[14px] leading-5 font-medium text-g-1 hover:underline">
              {p.question}
            </a>
          </div>
          {p.status !== "open" && <Result p={p} />}
        </div>
        {bet.fill && (
          <p className="text-[13px] text-g-2 tabular-nums">
            {money(bet.fill.usd)} on <span className="font-medium text-g-1">{p.outcome}</span>:{" "}
            {Number(bet.fill.shares.toFixed(2))} shares at {cents(bet.fill.avgPrice)}. Pays {money(bet.fill.shares)} if{" "}
            {p.outcome} wins.
            {bet.fill.partial && " The book ran out before the whole amount filled."}
          </p>
        )}
        <PositionStats p={p} />
      </div>
    </Panel>
  )
}

export function PositionsCard({ positions }: { positions: PositionsAnswer }) {
  const closed = positions.closed.slice(0, 5)
  const result = closed.reduce((sum, p) => sum + (p.pnlUsd ?? 0), 0)
  const all = [...positions.open, ...closed]
  const onlyPaper = all.length > 0 && all.every((p) => p.paper)
  return (
    <Panel
      venue={positions.venue ?? "prediction_bets"}
      title={`${positions.venueName ?? (positions.venues ? "Prediction markets" : "Polymarket")} · ${onlyPaper ? "practice bets" : "bets"}`}
      aside={onlyPaper ? <ModeBadge paper /> : undefined}
      footer={
        <>
          <span>{positions.open.length} open</span>
          <PanelLink kind="bets" href="/apps/prediction_bets">
            All bets
          </PanelLink>
        </>
      }
    >
      {all.length === 0 ? (
        <p className="px-4 py-5 text-[13px] text-g-3">No bets yet.</p>
      ) : (
        <>
          {positions.open.length > 0 && (
            <ul className="divide-y divide-border/60">
              {positions.open.map((p) => (
                <PredictionPositionRow key={p.id} position={p} />
              ))}
            </ul>
          )}
          {closed.length > 0 && (
            <FinishedGroup
              title={`Closed · latest ${closed.length}`}
              aside={signedMoney(Math.round(result * 100) / 100)}
              active={positions.open.length}
              className={cn(positions.open.length > 0 && "border-t border-border/60")}
              headerClassName="px-4 py-2.5 text-[12px] text-g-3"
            >
              <ul className="divide-y divide-border/60 border-t border-border/60">
                {closed.map((p) => (
                  <PredictionPositionRow key={p.id} position={p} />
                ))}
              </ul>
            </FinishedGroup>
          )}
        </>
      )}
    </Panel>
  )
}
