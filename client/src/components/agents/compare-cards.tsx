"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, XIcon } from "lucide-react"

import { LiveButton, PracticeButton } from "@/components/agents/mode-buttons"
import { Panel, PanelLink } from "@/components/agents/market-cards"
import { AMOUNT, AMOUNTS, cents, dateText, ModeBadge, money, PRESS, type CardRef } from "@/components/agents/prediction-cards"
import { AppMark } from "@/components/apps/apps-catalog"
import { DrawnCheck } from "@/components/kokonutui/ai-schedule"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useAnimation } from "@/hooks/use-animation"
import { errorInfo } from "@/lib/api/errors"
import type { PredictionLeg } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/*
 * The same prediction markets lined up across venues (prediction_compare):
 * each shared bet with what buying it costs on each venue now, the
 * cheapest marked, and a bet placed where the amount buys the most.
 */

export interface CompareQuote extends PredictionLeg {
  venueName: string
  question: string
  price: number
  /** The cheapest a share sells for now; null when nobody's selling. */
  ask: number | null
  url: string
}

export interface CompareSide {
  name: string
  quotes: CompareQuote[]
  best: string | null
  /** How far apart the asks are (0.04 = 4 points). */
  gap: number
}

export interface CompareLine {
  label: string
  sides: CompareSide[]
}

export interface CompareAnswer {
  venues: string[]
  query: string | null
  category: string | null
  comparisons: {
    title: string
    endDate: string | null
    events: { venue: string; venueName: string; title: string; url: string }[]
    lines: CompareLine[]
  }[]
  onlyOn: { venue: string; venueName: string; titles: string[] }[]
}

export function compareOf(output: unknown): CompareAnswer | null {
  const o = output as Record<string, unknown> | null | undefined
  return o?.shown && Array.isArray(o.venues) && Array.isArray(o.comparisons) ? (o as unknown as CompareAnswer) : null
}

const legOf = ({ venue, marketId, outcome }: CompareQuote): PredictionLeg => ({ venue, marketId, outcome })

/** A gap worth pointing out, in points. */
const NOTABLE_GAP = 0.02

/** One venue's price for a side: its logo and name, the ask, marked if it's the best. */
function VenuePrice({ quote, best }: { quote: CompareQuote; best: boolean }) {
  return (
    <span
      className={cn(
        "flex h-7 min-w-0 items-center gap-1.5 rounded-full px-2 text-[12.5px] tabular-nums ring-1",
        best
          ? "bg-(--g-accent-soft) font-semibold text-(--g-accent-text) ring-(--g-accent)/30"
          : "text-g-2 ring-border/60",
      )}
      title={
        quote.ask === null
          ? `${quote.venueName}: nobody is selling right now (shows ${cents(quote.price)})`
          : `${quote.venueName}: buy at ${cents(quote.ask)}${best ? ", the best price" : ""}`
      }
    >
      <AppMark appKey={quote.venue} className="size-3.5 shrink-0" />
      <span className="truncate">{quote.venueName}</span>
      <span className={cn(quote.ask === null && "text-g-4")}>{quote.ask === null ? "no sellers" : cents(quote.ask)}</span>
    </span>
  )
}

export function CompareCard({ answer, card }: { answer: CompareAnswer; card?: CardRef }) {
  const [open, setOpen] = React.useState<string | null>(null)
  const topic = answer.query ?? answer.category ?? "markets"
  return (
    <Panel
      venue="prediction_bets"
      title={`Compare · ${topic}`}
      footer={
        <>
          <span>{card ? "Tap a line to bet at the best price" : "Prices are what buying costs now"}</span>
          <PanelLink kind="bets" href="/apps/prediction_bets">
            Bets
          </PanelLink>
        </>
      }
    >
      {answer.comparisons.length === 0 ? (
        <p className="px-4 py-5 text-[13px] text-g-3">
          No market about “{topic}” is on more than one platform right now.
          {answer.onlyOn.length > 0 && ` Found only on ${answer.onlyOn.map((o) => o.venueName).join(" or ")}.`}
        </p>
      ) : (
        <ul className="divide-y divide-border/60">
          {answer.comparisons.map((c, ci) => (
            <li key={`${c.title}-${ci}`} className="flex flex-col gap-3 px-4 py-3.5">
              <div className="flex flex-col gap-1.5">
                <span className="text-[14.5px] leading-5 font-medium text-g-1">{c.title}</span>
                <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-g-3">
                  {c.events.map((e) => (
                    <a
                      key={e.venue}
                      href={e.url}
                      target="_blank"
                      rel="noreferrer"
                      title={`${e.venueName}: ${e.title}`}
                      className="flex items-center gap-1 rounded-full bg-foreground/[0.04] px-2 py-0.5 ring-1 ring-border/60 transition-colors hover:text-g-1"
                    >
                      <AppMark appKey={e.venue} className="size-3 shrink-0" />
                      {e.venueName}
                      <ArrowUpRightIcon className="size-3" />
                    </a>
                  ))}
                  {c.endDate && <span>Decided by {dateText(c.endDate)}</span>}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {c.lines.map((line, li) => {
                  const key = `${ci}-${li}`
                  const side = line.sides[0]
                  const tappable = !!card && side.quotes.some((q) => q.ask !== null)
                  return (
                    <div key={key} className="flex flex-col gap-2">
                      <button
                        type="button"
                        disabled={!tappable}
                        aria-expanded={open === key}
                        onClick={() => setOpen((now) => (now === key ? null : key))}
                        className={cn(
                          "flex flex-col gap-1.5 rounded-(--g-r-lg) px-2.5 py-2 text-left ring-1 ring-border/50",
                          tappable && "hover:bg-foreground/[0.03]",
                          open === key && "bg-foreground/[0.03]",
                          tappable && PRESS,
                        )}
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate text-[13.5px] font-medium text-g-1">
                            {line.label} <span className="font-normal text-g-3">· {side.name}</span>
                          </span>
                          {side.gap >= NOTABLE_GAP && (
                            <span className="shrink-0 text-[11.5px] text-g-3 tabular-nums">
                              {Math.round(side.gap * 100)} pts apart
                            </span>
                          )}
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          {side.quotes.map((q) => (
                            <VenuePrice key={q.venue} quote={q} best={side.best === q.venue} />
                          ))}
                        </span>
                      </button>
                      {card && open === key && (
                        <BestTicket card={card} line={line} onClose={() => setOpen(null)} />
                      )}
                    </div>
                  )
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** A value that settles after the user stops typing. */
function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = React.useState(value)
  React.useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return settled
}

/**
 * A bet on a compared line at the best price: the side, how much, what
 * it buys on each platform now (walked through each book), and Practice
 * or Live. The bet goes where it buys the most; live, among the
 * platforms that take live bets (Polymarket so far).
 */
function BestTicket({ card, line, onClose }: { card: CardRef; line: CompareLine; onClose: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const fade = useAnimation("fade")
  const [sideName, setSideName] = React.useState(line.sides[0].name)
  const [amount, setAmount] = React.useState("10")
  const [confirmLive, setConfirmLive] = React.useState(false)
  const side = line.sides.find((s) => s.name === sideName) ?? line.sides[0]
  const legs = side.quotes.map(legOf)
  const usd = AMOUNT.test(amount) ? Number(amount) : 0
  const valid = usd >= 1 && usd <= 10_000
  const settledUsd = useSettled(usd)
  const quotes = useQuery({
    ...trpc.predictions.quotes.queryOptions({ legs, amountUsd: settledUsd }),
    enabled: legs.length >= 2 && settledUsd >= 1 && settledUsd <= 10_000,
    staleTime: 10_000,
  })
  // Live bets go only to the venues that take them.
  const venues = useQuery({ ...trpc.predictions.venues.queryOptions(), staleTime: 60_000 })
  const liveVenues = (venues.data ?? []).filter((v) => v.live && legs.some((l) => l.venue === v.key))
  const takesLive = liveVenues.length > 0
  const place = useMutation(
    trpc.predictions.bestBet.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.predictions.positions.queryFilter())
      },
    }),
  )
  const go = (paper: boolean) => {
    if (valid && !place.isPending) place.mutate({ ...card, legs, amountUsd: usd, paper })
  }
  const id = React.useId()

  if (place.data) {
    const { fill, position, venueName, paper, route } = place.data
    return (
      <div {...fade} className="flex flex-col gap-2 rounded-(--g-r-lg) bg-foreground/[0.03] p-3 ring-1 ring-border/60">
        <div className="flex items-start gap-2 text-[13px] text-g-1">
          <DrawnCheck />
          <span className="min-w-0 flex-1">
            {paper ? "Practice bet" : "Live bet"} placed on <span className="font-medium">{venueName}</span>
            {route && route.length > 1 ? ", the best price of " + route.length : ""}: {money(fill.usd)} on{" "}
            <span className="font-medium">{position.outcome}</span>, {Number(fill.shares.toFixed(2))} shares at{" "}
            {cents(fill.avgPrice)}. Pays {money(fill.shares)} if it wins.
          </span>
        </div>
        <div className="flex items-center gap-2 pl-7">
          <ModeBadge paper={paper} />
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
        <span className="min-w-0 text-[12.5px] leading-[18px] text-g-2">
          {line.label}: the bet goes to the platform where it buys the most shares now.
        </span>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="-mt-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      {line.sides.length > 1 && (
        <div role="radiogroup" aria-label="Outcome" className="flex gap-1.5">
          {line.sides.map((s) => (
            <button
              key={s.name}
              type="button"
              role="radio"
              aria-checked={s.name === side.name}
              onClick={() => {
                setSideName(s.name)
                setConfirmLive(false)
              }}
              className={cn(
                "flex h-9 min-w-0 flex-1 items-center justify-center truncate rounded-(--g-r-lg) px-3 text-[13.5px] font-semibold",
                PRESS,
                s.name === side.name
                  ? "bg-(--g-accent-soft) text-(--g-accent-text) ring-1 ring-(--g-accent)/30"
                  : "bg-foreground/[0.05] text-g-2 ring-1 ring-border/60 hover:text-g-1",
              )}
            >
              {s.name}
            </button>
          ))}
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
      {legs.length < 2 ? (
        <p className="text-[12.5px] text-g-3">Only one platform has this side right now: the bet goes there.</p>
      ) : !valid ? (
        <p className="text-[12.5px] text-g-3">From $1 to $10,000.</p>
      ) : quotes.isPending ? (
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-9 rounded-(--g-r-lg)" />
          <Skeleton className="h-9 rounded-(--g-r-lg)" />
        </div>
      ) : quotes.isError ? (
        <p className="text-[12.5px] text-(--g-danger)">{errorInfo(quotes.error).message}</p>
      ) : (
        <ul aria-label={`What ${money(settledUsd)} buys on each platform`} className="flex flex-col gap-1.5">
          {quotes.data.quotes.map((q) => {
            const best = quotes.data.best === q.venue
            return (
              <li
                key={q.venue}
                className={cn(
                  "flex items-center gap-2.5 rounded-(--g-r-lg) px-2.5 py-2 text-[12.5px] ring-1",
                  best ? "bg-(--g-accent-soft) ring-(--g-accent)/30" : "ring-border/60",
                )}
              >
                <AppMark appKey={q.venue} className="size-4 shrink-0" />
                <span className={cn("w-20 shrink-0 truncate", best ? "font-semibold text-(--g-accent-text)" : "text-g-1")}>
                  {q.venueName}
                </span>
                {q.error ? (
                  <span className="min-w-0 truncate text-g-3">{q.error}</span>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-g-2 tabular-nums">
                    {Number(q.shares.toFixed(2))} shares at {cents(q.avgPrice)} · pays {money(q.payoutUsd)}
                    {q.partial && " · the book runs out"}
                  </span>
                )}
                {best && (
                  <span className="ml-auto shrink-0 text-[11.5px] font-semibold text-(--g-accent-text)">
                    Best{quotes.data.extraUsd ? ` · +${money(quotes.data.extraUsd)}` : ""}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {takesLive && liveVenues.length < legs.length && (
        <p className="text-[12px] text-g-3">
          Live bets go to {liveVenues.map((v) => v.name).join(" or ")} (the only{" "}
          {liveVenues.length === 1 ? "platform" : "platforms"} here taking them) and need your account there.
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
            busy={place.isPending && !!place.variables && !place.variables.paper}
            onClick={() => {
              if (!confirmLive) return setConfirmLive(true)
              setConfirmLive(false)
              go(false)
            }}
          >
            {confirmLive ? `Confirm live bet ${money(usd)}` : `Live bet${valid ? ` ${money(usd)}` : ""}`}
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
