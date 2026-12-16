"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FlaskConicalIcon, XIcon, ZapIcon } from "lucide-react"

import { SideBadge } from "@/components/apps/perps"
import { StrategyStatus } from "@/components/apps/strategies-center"
import { FooterLink, MarketName, Panel, priceText } from "@/components/agents/market-cards"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import type { CandleBar, PerpsStrategy } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/*
 * Trade ideas an agent found in the candles (hyperliquid_find_ideas): each
 * a strategy waiting to be started, with its levels and why. The user
 * starts one on paper or live from here (the tap is the approval; the
 * server reads the idea from the saved reply, not from this card) or
 * dismisses it. Chosen by the answer's shape, like the other trading cards.
 */

export interface Idea {
  id: string
  market: string
  name: string
  side: "long" | "short"
  trigger: "above" | "below"
  triggerPrice: string
  stopLoss: string
  takeProfit: string
  price: number
  distancePercent: number
  rewardRisk: number
  reason: string
  /** How good the setup is, 0 to 100 (not its chance of winning), and its parts. Missing on ideas found before scores. */
  score?: number
  scoreParts?: { trend: number; rewardRisk: number; nearness: number }
  sizeUsd: string
  leverage: number
  expiresInHours: number
  candles: CandleBar[]
}

export interface IdeasAnswer {
  venue: string
  venueName?: string
  interval: string
  ideas: Idea[]
  scanned: { market: string; trend: "up" | "down" | "sideways" | null; price: number | null; ideas: number; error?: string }[]
}

type Answer = Record<string, unknown> | null | undefined

export function ideasOf(output: unknown): IdeasAnswer | null {
  const o = output as Answer
  return o?.shown && typeof o.venue === "string" && typeof o.interval === "string" && Array.isArray(o.ideas) && Array.isArray(o.scanned)
    ? (o as unknown as IdeasAnswer)
    : null
}

const LIVE: PerpsStrategy["status"][] = ["active", "firing", "open"]
const TREND = { up: "Up", down: "Down", sideways: "Sideways" } as const

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 })

/** How long it waits, in words. */
function waitText(hours: number) {
  if (hours < 24) return `${hours} hours`
  const days = Math.round(hours / 24)
  return days === 1 ? "a day" : `${days} days`
}

/** The idea's strategy, if one is running from it (matched by its levels). */
const runningFrom = (idea: Idea, strategies: PerpsStrategy[]) =>
  strategies.find(
    (s) =>
      LIVE.includes(s.status) &&
      s.market === idea.market &&
      s.side === idea.side &&
      s.trigger === idea.trigger &&
      s.triggerPrice === Number(idea.triggerPrice),
  )

/** The last candles' closes as a line, with the idea's level dashed across: where the price is against it. */
function Sparkline({ idea }: { idea: Idea }) {
  const W = 112
  const H = 36
  const level = Number(idea.triggerPrice)
  const closes = idea.candles.map((k) => k.c)
  if (closes.length < 2) return null
  const low = Math.min(...closes, level)
  const high = Math.max(...closes, level)
  const y = (p: number) => 2 + ((high - p) / (high - low || 1)) * (H - 4)
  const x = (i: number) => (i / (closes.length - 1)) * W
  const path = closes.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(c).toFixed(1)}`).join(" ")
  const up = closes.at(-1)! >= closes[0]
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="shrink-0 overflow-visible">
      <line x1={0} x2={W} y1={y(level)} y2={y(level)} strokeDasharray="3 3" className="stroke-(--g-accent)" strokeWidth={1} />
      <path d={path} fill="none" strokeWidth={1.5} strokeLinejoin="round" className={up ? "stroke-(--g-st-done)" : "stroke-(--g-danger)"} />
      <circle cx={W} cy={y(closes.at(-1)!)} r={2} className={up ? "fill-(--g-st-done)" : "fill-(--g-danger)"} />
    </svg>
  )
}

/** A score's band: its colour and word. */
function bandOf(score: number) {
  return score >= 65
    ? { word: "Strong", stroke: "stroke-(--g-st-done)", text: "text-(--g-st-done-text)" }
    : score >= 45
      ? { word: "Fair", stroke: "stroke-(--g-st-needs)", text: "text-(--g-st-needs)" }
      : { word: "Weak", stroke: "stroke-(--g-danger)", text: "text-(--g-danger)" }
}

/** The setup score as a ring filled to it, the number inside, its band under. */
function ScoreRing({ score, parts }: { score: number; parts?: Idea["scoreParts"] }) {
  const R = 19
  const C = 2 * Math.PI * R
  const band = bandOf(score)
  return (
    <div
      className="flex shrink-0 flex-col items-center gap-0.5"
      title={`Setup score ${score} of 100${parts ? `: trend ${parts.trend}, reward vs risk ${parts.rewardRisk}, near the price ${parts.nearness}` : ""}. It rates the setup, not the chance it wins.`}
    >
      <div className="relative size-12">
        <svg viewBox="0 0 48 48" className="size-12 -rotate-90" aria-hidden>
          <circle cx={24} cy={24} r={R} fill="none" strokeWidth={4} className="stroke-foreground/[0.08]" />
          <circle
            cx={24}
            cy={24}
            r={R}
            fill="none"
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - score / 100)}
            className={band.stroke}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[15px] font-semibold text-g-1 tabular-nums">
          {score}
        </span>
      </div>
      <span className={cn("text-[11px] leading-3.5 font-medium", band.text)}>{band.word}</span>
    </div>
  )
}

/** What it risks and could make at its size, in dollars, as a red and green bar (before fees). */
function RiskReward({ idea }: { idea: Idea }) {
  const entry = Number(idea.triggerPrice)
  const size = Number(idea.sizeUsd)
  const risk = (size * Math.abs(entry - Number(idea.stopLoss))) / entry
  const reward = (size * Math.abs(Number(idea.takeProfit) - entry)) / entry
  const riskShare = (risk / (risk + reward || 1)) * 100
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 t-meta tabular-nums">
        <span className="text-g-3">
          Risks <span className="font-semibold text-(--g-danger)">{usd(risk)}</span>
        </span>
        <span className="text-g-3">{idea.rewardRisk} : 1</span>
        <span className="text-g-3">
          Could make <span className="font-semibold text-(--g-st-done-text)">{usd(reward)}</span>
        </span>
      </div>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        <span className="rounded-l-full bg-(--g-danger)" style={{ width: `${riskShare}%` }} />
        <span className="flex-1 rounded-r-full bg-(--g-st-done)" />
      </div>
    </div>
  )
}

function Level({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate t-meta text-g-3">{label}</dt>
      <dd className={cn("truncate t-body-strong tabular-nums", className ?? "text-g-1")}>{value}</dd>
    </div>
  )
}

function IdeaRow({
  idea,
  best,
  running,
  onStart,
  starting,
  error,
}: {
  idea: Idea
  /** The best scored of several. */
  best: boolean
  running?: PerpsStrategy
  onStart: (paper: boolean) => void
  /** Which way it's being started, while it is. */
  starting: "paper" | "live" | null
  error?: string
}) {
  const [dismissed, setDismissed] = React.useState(false)
  // Live spends real money: a second tap confirms it.
  const [confirmLive, setConfirmLive] = React.useState(false)
  const isLong = idea.side === "long"
  const level = Number(idea.triggerPrice)

  if (dismissed)
    return (
      <li className="flex items-center justify-between gap-3 px-4 py-2.5 t-meta text-g-3">
        <span className="flex min-w-0 items-center gap-1.5">
          <MarketName market={idea.market} /> · {idea.name} dismissed
        </span>
        <button type="button" onClick={() => setDismissed(false)} className="rounded-(--g-r-2xs) px-1.5 py-0.5 text-g-2 outline-hidden hover:bg-foreground/[0.05] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50">
          Undo
        </button>
      </li>
    )

  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-center gap-2 t-body-strong text-g-1">
            <MarketName market={idea.market} />
            <SideBadge isLong={isLong} leverage={idea.leverage} />
            <span className="truncate t-meta text-g-3">{idea.name}</span>
            {best && (
              <span className="shrink-0 rounded-full bg-(--g-accent-soft) px-2 py-0.5 text-[11px] font-medium text-(--g-accent-text)">
                Best setup
              </span>
            )}
          </div>
          <p className="t-side text-g-2">{idea.reason}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden sm:block">
            <Sparkline idea={idea} />
          </span>
          {typeof idea.score === "number" && <ScoreRing score={idea.score} parts={idea.scoreParts} />}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Level
          label={`Opens ${idea.trigger}`}
          value={`$${priceText(level)}`}
          className="text-(--g-accent-text)"
        />
        <Level label="Stop loss" value={`$${priceText(Number(idea.stopLoss))}`} className="text-(--g-danger)" />
        <Level label="Take profit" value={`$${priceText(Number(idea.takeProfit))}`} className="text-(--g-st-done-text)" />
        <Level label="Away" value={`${idea.distancePercent}%`} />
      </dl>

      <RiskReward idea={idea} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="t-meta text-g-3 tabular-nums">
          Now ${priceText(idea.price)} · {usd(Number(idea.sizeUsd))} at {idea.leverage}x · waits{" "}
          {waitText(idea.expiresInHours)}
        </span>
        {running ? (
          <span className="ml-auto flex items-center gap-2">
            <StrategyStatus status={running.status} />
            <span className="t-meta text-g-3">{running.paper ? "On paper" : "Live"}</span>
            <FooterLink href="/apps/trading_strategies">View</FooterLink>
          </span>
        ) : (
          <span className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" disabled={starting !== null} onClick={() => setDismissed(true)}>
              <XIcon data-icon="inline-start" />
              Dismiss
            </Button>
            {confirmLive ? (
              <>
                <Button size="sm" variant="ghost" disabled={starting !== null} onClick={() => setConfirmLive(false)}>
                  Back
                </Button>
                <Button size="sm" disabled={starting !== null} onClick={() => onStart(false)}>
                  {starting === "live" ? <Spinner data-icon="inline-start" /> : <ZapIcon data-icon="inline-start" />}
                  Start live, {usd(Number(idea.sizeUsd))}
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline" disabled={starting !== null} onClick={() => setConfirmLive(true)}>
                  <ZapIcon data-icon="inline-start" />
                  Live
                </Button>
                <Button size="sm" disabled={starting !== null} onClick={() => onStart(true)}>
                  {starting === "paper" ? <Spinner data-icon="inline-start" /> : <FlaskConicalIcon data-icon="inline-start" />}
                  Paper
                </Button>
              </>
            )}
          </span>
        )}
      </div>
      {error && !running && <p className="t-meta text-(--g-danger)">{error}</p>}
    </li>
  )
}

/** The ideas from one scan, nearest to the price first; or, with none, what each market is doing. */
export function IdeasCard({ ideas: answer, messageId, toolCallId }: { ideas: IdeasAnswer; messageId: string; toolCallId: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const strategies = useQuery({ ...trpc.hyperliquid.strategies.queryOptions(), enabled: answer.ideas.length > 0 })
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const start = useMutation(
    trpc.hyperliquid.startIdea.mutationOptions({
      onSuccess: async (_data, pick) => {
        setErrors((e) => {
          const rest = { ...e }
          delete rest[pick.ideaId]
          return rest
        })
        await queryClient.invalidateQueries(trpc.hyperliquid.strategies.queryFilter())
      },
      onError: (error, pick) => setErrors((e) => ({ ...e, [pick.ideaId]: errorInfo(error).message })),
    }),
  )
  const name = answer.venueName ?? answer.venue
  const all = strategies.data?.strategies ?? []

  return (
    <Panel
      venue={answer.venue}
      title={`Trade ideas · ${name} · ${answer.interval} candles`}
      aside={<span>{answer.ideas.length ? `${answer.ideas.length} found · best first` : "None near the price"}</span>}
      footer={
        <>
          <span>Scores rate the setup, not the chance it wins · before fees</span>
          <FooterLink href="/apps/trading_strategies">Strategies</FooterLink>
        </>
      }
    >
      {answer.ideas.length ? (
        <ul className="flex flex-col divide-y divide-border/60">
          {answer.ideas.map((idea, i) => (
            <IdeaRow
              key={idea.id}
              idea={idea}
              // Scored best first; marked when there's a choice, and it's a fair one at least.
              best={i === 0 && answer.ideas.length > 1 && (idea.score ?? 0) >= 45}
              running={runningFrom(idea, all)}
              error={errors[idea.id]}
              starting={
                start.isPending && start.variables?.ideaId === idea.id ? (start.variables.paper ? "paper" : "live") : null
              }
              onStart={(paper) => start.mutate({ messageId, toolCallId, ideaId: idea.id, paper })}
            />
          ))}
        </ul>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {answer.scanned.map((s) => (
            <li key={s.market} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <MarketName market={s.market} className="t-body-strong text-g-1" />
              <span className="flex items-center gap-3 t-meta text-g-3 tabular-nums">
                {s.error ?? (
                  <>
                    <span>{s.trend ? TREND[s.trend] : "No trend yet"}</span>
                    {s.price !== null && <span className="text-g-1">${priceText(s.price)}</span>}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
