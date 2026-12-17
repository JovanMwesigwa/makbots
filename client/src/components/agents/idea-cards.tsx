"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useChatSender } from "@/components/agents/chat-sender"
import { LiveButton, PracticeButton } from "@/components/agents/mode-buttons"
import { AutomateButton } from "@/components/agents/playbook-offer"
import { WalletDeposit } from "@/components/agents/wallet-deposit"
import { SideBadge } from "@/components/apps/perps"
import { StrategyStatus } from "@/components/apps/strategies-center"
import { MarketName, Panel, PanelLink, priceText } from "@/components/agents/market-cards"
import { TextButton } from "@/components/agents/perps-cards"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import type { CandleBar, PerpsStrategy } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { cardKey, useCardStore } from "@/stores/card-store"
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
  /** false: its market isn't in the agent's rules, so it can only run on paper. */
  allowed?: boolean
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
  return o?.shown && !o.mood && typeof o.venue === "string" && typeof o.interval === "string" && Array.isArray(o.ideas) && Array.isArray(o.scanned)
    ? (o as unknown as IdeasAnswer)
    : null
}

export interface Watch {
  market: string
  price: number
  change24hPercent: number
  fundingHourlyPercent: number
  trend: string | null
  why: string[]
}

export type OpportunitiesAnswer = IdeasAnswer & {
  /** The markets it's on, when the user named some; the whole market otherwise. */
  focus?: string[]
  at: string
  mood: {
    up: number
    down: number
    sideways: number
    scanned: number
    lean: "up" | "down" | "mixed"
    btc?: { price: number; change24hPercent: number | null; trend: string | null }
  }
  watch: Watch[]
}

export function opportunitiesOf(output: unknown): OpportunitiesAnswer | null {
  const o = output as Answer
  return o?.shown && typeof o.venue === "string" && typeof o.mood === "object" && o.mood && Array.isArray(o.ideas) && Array.isArray(o.watch)
    ? (o as unknown as OpportunitiesAnswer)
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

type Tone = "good" | "bad" | "warn" | "plain"

const TONE: Record<Tone, string> = {
  good: "bg-(--g-st-done)",
  bad: "bg-(--g-danger)",
  warn: "bg-(--g-st-needs)",
  plain: "bg-foreground/35",
}

/** What stands out about an idea, from its own numbers: the setup, reward vs risk, how far, leverage. */
function ideaSignals(idea: Idea): { tone: Tone; text: string }[] {
  const out: { tone: Tone; text: string }[] = []
  if (typeof idea.score === "number") {
    out.push({
      tone: idea.score >= 70 ? "good" : idea.score < 45 ? "warn" : "plain",
      text: `Setup scores ${idea.score} of 100${idea.scoreParts ? ` (trend ${idea.scoreParts.trend}, reward vs risk ${idea.scoreParts.rewardRisk}, near the price ${idea.scoreParts.nearness})` : ""}: it rates the setup, not the chance it wins`,
    })
  }
  if (idea.rewardRisk >= 2) out.push({ tone: "good", text: `Could make ${idea.rewardRisk}x what it risks if the take profit is hit` })
  else if (idea.rewardRisk < 1.5)
    out.push({ tone: "warn", text: `Makes only ${idea.rewardRisk}x what it risks: it needs to win more often than it loses` })
  else out.push({ tone: "plain", text: `Makes ${idea.rewardRisk}x what it risks if it works` })

  const wait = waitText(idea.expiresInHours)
  if (idea.distancePercent <= 1) out.push({ tone: "plain", text: `Close: a ${idea.distancePercent}% move opens it, so it may start soon` })
  else if (idea.distancePercent >= 5)
    out.push({ tone: "warn", text: `Needs a ${idea.distancePercent}% move first: it may never open in the ${wait} it waits` })
  else out.push({ tone: "plain", text: `Opens after a ${idea.distancePercent}% move, if it comes within ${wait}` })

  const entry = Number(idea.triggerPrice)
  const stopPct = entry ? (Math.abs(entry - Number(idea.stopLoss)) / entry) * 100 : 0
  const leverage = Math.max(idea.leverage, 1)
  if (idea.leverage >= 10)
    out.push({
      tone: "warn",
      text: `At ${idea.leverage}x, a ${Number((100 / leverage).toFixed(1))}% move against it takes the whole margin: the stop at ${Number(stopPct.toFixed(1))}% has to fill`,
    })
  else
    out.push({
      tone: "plain",
      text: `${usd(Number(idea.sizeUsd) / leverage)} of margin at ${idea.leverage}x; the stop is ${Number(stopPct.toFixed(1))}% away`,
    })
  return out
}

/** An idea in words: what happens if it opens, what stands out, and asking the agent for a second look. */
function IdeaCheck({ idea }: { idea: Idea }) {
  const sender = useChatSender()
  const [asked, setAsked] = React.useState(false)
  const entry = Number(idea.triggerPrice)
  const size = Number(idea.sizeUsd)
  const risk = (size * Math.abs(entry - Number(idea.stopLoss))) / entry
  const reward = (size * Math.abs(Number(idea.takeProfit) - entry)) / entry
  const wait = waitText(idea.expiresInHours)
  const ask = async () => {
    if (!sender) return
    const ok = await sender.send(
      `Analyze this trade idea before I start it: ${idea.name}, a ${idea.side} on ${idea.market} (Hyperliquid) that opens ${idea.trigger} $${priceText(entry)}, with a stop loss at $${priceText(Number(idea.stopLoss))} and a take profit at $${priceText(Number(idea.takeProfit))}, ${usd(size)} at ${idea.leverage}x. The price is $${priceText(idea.price)} now. Look at the chart, funding and order book, then tell me the risks and what you make of it. Don't start it.`,
    )
    if (ok) setAsked(true)
  }
  return (
    <div className="flex flex-col gap-3 rounded-(--g-r-lg) bg-background p-3 ring-1 ring-border/60">
      <p className="text-[12.5px] leading-[18px] text-g-2">
        If {idea.market} goes {idea.trigger} ${priceText(entry)} within {wait}, it opens a {idea.side} of {usd(size)} at{" "}
        {idea.leverage}x. It closes at the take profit for about{" "}
        <span className="text-(--g-st-done-text)">+{usd(reward)}</span> or at the stop loss for about{" "}
        <span className="text-(--g-danger)">-{usd(risk)}</span>, before fees. If the price doesn&apos;t get there in time,
        nothing opens and nothing is spent.
      </p>
      <ul className="flex flex-col gap-1">
        {ideaSignals(idea).map((s) => (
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
                The levels come from the candles, not a forecast. Want a second look first?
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

/** Which idea on which card. */
interface IdeaRef {
  messageId: string
  toolCallId: string
  ideaId: string
}

const STEPS = ["Wallet", "Funds", "Start"] as const

/** Where the live flow is: wallet, funds or start, as a row of three. */
function Progress({ at }: { at: number }) {
  return (
    <ol className="flex items-center gap-1.5 t-meta">
      {STEPS.map((label, i) => (
        <li key={label} className="flex items-center gap-1.5">
          {i > 0 && <span className={cn("h-px w-4", i <= at ? "bg-(--g-st-done)" : "bg-border")} aria-hidden />}
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full text-[10px] font-semibold",
              i < at ? "bg-(--g-st-done) text-white" : i === at ? "bg-primary text-primary-foreground" : "bg-foreground/[0.07] text-g-3",
            )}
          >
            {i < at ? <CheckIcon className="size-2.5" /> : i + 1}
          </span>
          <span className={i === at ? "font-medium text-g-1" : "text-g-3"}>{label}</span>
        </li>
      ))}
    </ol>
  )
}

/**
 * Starting an idea live, one step at a time in the card, until it's
 * running: a wallet if there's none, then the money it needs (moved from
 * the wallet on a tap, or, with none there, the wallet's QR code to send
 * USDC to, waiting until it lands), then the start itself. Each step reads
 * the account again, so it moves on by itself once something arrives.
 */
function LiveFlow({
  idea,
  pick,
  starting,
  error,
  onStart,
  onPaper,
  onBack,
}: {
  idea: Idea
  pick: IdeaRef
  starting: "paper" | "live" | null
  error?: string
  onStart: () => void
  onPaper: () => void
  onBack: () => void
}) {
  const trpc = useTRPC()
  const [moving, setMoving] = React.useState(false)
  const plan = useQuery({
    ...trpc.hyperliquid.livePlan.queryOptions(pick),
    // Waiting on something outside the card (a wallet, USDC sent, a deposit landing): look again every few seconds.
    refetchInterval: (q) => {
      const p = q.state.data
      if (!p) return false
      if (!p.wallet) return 5000
      if (p.ready) return false
      return moving ? 3000 : p.receive ? 5000 : false
    },
  })
  const fund = useMutation(trpc.hyperliquid.fundIdea.mutationOptions({ onSuccess: () => setMoving(true) }))
  const p = plan.data
  const size = usd(Number(idea.sizeUsd))
  const at = !p || !p.wallet ? 0 : p.ready ? 2 : 1

  const body = (() => {
    if (plan.isPending)
      return (
        <span className="flex items-center gap-2 t-meta text-g-3">
          <Spinner /> Getting it ready…
        </span>
      )
    if (plan.isError || !p) return <p className="t-meta text-(--g-danger)">{errorInfo(plan.error).message}</p>
    if (!p.wallet)
      return (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] leading-5 font-medium text-g-1">First, a wallet of your own</p>
          <p className="text-[12.5px] leading-[18px] text-g-2">
            Live trades use your own Privy wallet: its Hyperliquid account holds the money, and only you can move it out.
            Set it up, then come back here: this card carries on by itself.
          </p>
          <div className="flex items-center gap-2 pt-0.5">
            <Link href="/apps/wallet" target="_blank" className={buttonVariants({ size: "sm" })}>
              Set up wallet
            </Link>
            <span className="flex items-center gap-1.5 t-meta text-g-3">
              <Spinner className="size-3" /> Waiting for it
            </span>
          </div>
        </div>
      )
    if (p.ready)
      return (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] leading-5 font-medium text-g-1">Ready to start</p>
          <p className="text-[12.5px] leading-[18px] text-g-2">
            It waits for {idea.market} to go {idea.trigger} ${priceText(Number(idea.triggerPrice))}, then opens a {idea.side}{" "}
            of {size} at {idea.leverage}x, with its stop loss at ${priceText(Number(idea.stopLoss))} and take profit at $
            {priceText(Number(idea.takeProfit))}. It holds about {usd(p.marginUsd)} of your {usd(p.freeUsd)} as margin, and
            can lose at most that. You can cancel it any time before it opens.
          </p>
          {error && <p className="t-meta text-(--g-danger)">{error}</p>}
        </div>
      )
    const short = `This trade holds about ${usd(p.marginUsd)} as margin; your Hyperliquid account has ${usd(p.freeUsd)}.`
    if (moving)
      return (
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-2 text-[13px] leading-5 font-medium text-g-1">
            <Spinner className="size-3.5" /> Moving it to Hyperliquid…
          </p>
          <p className="text-[12.5px] leading-[18px] text-g-2">It usually lands in under a minute. This card moves on when it does.</p>
        </div>
      )
    if (p.deposit)
      return (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] leading-5 font-medium text-g-1">Move {usd(Number(p.deposit.amount))} to Hyperliquid</p>
          <p className="text-[12.5px] leading-[18px] text-g-2">
            {short} Your wallet has the USDC on {p.deposit.from}: move {p.deposit.amount} USDC over, and about{" "}
            {p.deposit.receive} arrives {p.deposit.arrives}.
          </p>
          <p className="t-meta text-g-3">Fees: {p.deposit.fees}</p>
          {fund.error && <p className="t-meta text-(--g-danger)">{errorInfo(fund.error).message}</p>}
        </div>
      )
    if (p.receive)
      return (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <p className="text-[13px] leading-5 font-medium text-g-1">
              Add {usd(Number(p.receive.amount))} of USDC to your wallet
            </p>
            <p className="text-[12.5px] leading-[18px] text-g-2">
              {short} Send at least {p.receive.amount} USDC on {p.receive.chain.name} to your wallet, from an exchange or
              another wallet. Once it lands, the next step is one tap to move it to Hyperliquid.
            </p>
          </div>
          <WalletDeposit deposit={{ walletApp: "wallet", address: p.receive.address, chain: p.receive.chain, token: p.receive.token }} />
          <span className="flex items-center gap-1.5 t-meta text-g-3">
            <Spinner className="size-3" /> Waiting for the USDC to arrive
          </span>
        </div>
      )
    return null
  })()

  return (
    <div className="flex flex-col gap-3 rounded-(--g-r-lg) bg-background p-3 ring-1 ring-border/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="t-body-strong text-g-1">Place live trade · {size}</span>
        <Progress at={at} />
      </div>
      {body}
      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border/60 pt-2.5">
        {at < 2 && <span className="mr-auto t-meta text-g-3">Not sure yet? A practice trade runs the same way with pretend money.</span>}
        <Button size="sm" variant="ghost" disabled={starting !== null || fund.isPending} onClick={onBack}>
          Back
        </Button>
        {at < 2 && (
          <PracticeButton disabled={starting !== null} busy={starting === "paper"} onClick={onPaper}>
            Practice instead
          </PracticeButton>
        )}
        {p?.wallet && !p.ready && p.deposit && !moving && (
          <LiveButton disabled={fund.isPending} busy={fund.isPending} onClick={() => fund.mutate(pick)}>
            Move {usd(Number(p.deposit.amount))} to Hyperliquid
          </LiveButton>
        )}
        {p?.wallet && p.ready && (
          <LiveButton disabled={starting !== null} busy={starting === "live"} onClick={onStart}>
            Place live trade, {size}
          </LiveButton>
        )}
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
  storeKey,
  rank,
  best,
  running,
  onStart,
  starting,
  error,
  pick,
}: {
  idea: Idea
  /** Where its dismissal is remembered (cardKey). */
  storeKey: string
  /** Its place in the brief, from 1. */
  rank?: number
  /** The best scored of several. */
  best: boolean
  running?: PerpsStrategy
  onStart: (paper: boolean) => void
  /** Which way it's being started, while it is. */
  starting: "paper" | "live" | null
  error?: string
  /** Which idea on which card, for starting it live. */
  pick: IdeaRef
}) {
  // Remembered in this browser: still dismissed after leaving the chat, a reload or a restart.
  const dismissed = useCardStore((s) => storeKey in s.dismissed)
  const setStored = useCardStore((s) => s.setDismissed)
  const setDismissed = (value: boolean) => setStored(storeKey, value)
  // Live spends real money: a second tap confirms it.
  const [confirmLive, setConfirmLive] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  // A pending confirm doesn't wait across pages: closed when this one is hidden.
  React.useLayoutEffect(() => () => setConfirmLive(false), [])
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
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 t-body-strong text-g-1">
            {rank !== undefined && (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/[0.07] text-[11px] font-semibold text-g-2 tabular-nums">
                {rank}
              </span>
            )}
            <MarketName market={idea.market} className="shrink-0" />
            <span className="shrink-0 whitespace-nowrap">
              <SideBadge isLong={isLong} leverage={idea.leverage} />
            </span>
            <span className="shrink-0 whitespace-nowrap t-meta text-g-3">{idea.name}</span>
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

      {open && <IdeaCheck idea={idea} />}

      {confirmLive && !running && (
        <LiveFlow
          idea={idea}
          pick={pick}
          starting={starting}
          error={error}
          onBack={() => setConfirmLive(false)}
          onPaper={() => onStart(true)}
          onStart={() => onStart(false)}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 t-meta text-g-3 tabular-nums">
          <TextButton aria-expanded={open} onClick={() => setOpen((o) => !o)} className="-ml-1.5 inline-flex items-center gap-0.5 text-(--g-accent-text)">
            Breakdown
            <ChevronDownIcon className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </TextButton>
          <span>
            Now ${priceText(idea.price)} · {usd(Number(idea.sizeUsd))} at {idea.leverage}x · waits{" "}
            {waitText(idea.expiresInHours)}
          </span>
        </span>
        {running ? (
          <span className="ml-auto flex items-center gap-2">
            <StrategyStatus status={running.status} />
            <span className="t-meta text-g-3">{running.paper ? "On paper" : "Live"}</span>
            <AutomateButton what={`this ${idea.side} idea on ${idea.market}`} />
            <PanelLink kind="strategies" href="/apps/trading_strategies">View</PanelLink>
          </span>
        ) : (
          <span className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" disabled={starting !== null} onClick={() => setDismissed(true)}>
              <XIcon data-icon="inline-start" />
              Dismiss
            </Button>
            {!confirmLive && (
              <>
                <PracticeButton disabled={starting !== null} busy={starting === "paper"} onClick={() => onStart(true)}>
                  Practice trade
                </PracticeButton>
                <LiveButton disabled={starting !== null} onClick={() => setConfirmLive(true)}>
                  Place live trade
                </LiveButton>
              </>
            )}
          </span>
        )}
      </div>
      {error && !running && !confirmLive && <p className="t-meta text-(--g-danger)">{error}</p>}
    </li>
  )
}

/** Starting ideas from a card: what's running already, each one's error, and the start. */
function useIdeaStarts(messageId: string, toolCallId: string, enabled: boolean) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const strategies = useQuery({ ...trpc.hyperliquid.strategies.queryOptions(), enabled })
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
  return {
    strategies: strategies.data?.strategies ?? [],
    errors,
    startingOf: (id: string) =>
      start.isPending && start.variables?.ideaId === id ? (start.variables.paper ? "paper" : "live") : null,
    start: (id: string, paper: boolean) => start.mutate({ messageId, toolCallId, ideaId: id, paper }),
  }
}

/** Ideas as rows, best scored first: the first marked when there's a choice and it's a fair one at least. */
function IdeaList({
  ideas,
  messageId,
  toolCallId,
  ranked = false,
}: {
  ideas: Idea[]
  messageId: string
  toolCallId: string
  ranked?: boolean
}) {
  const starts = useIdeaStarts(messageId, toolCallId, ideas.length > 0)
  return (
    <ul className="flex flex-col divide-y divide-border/60">
      {ideas.map((idea, i) => (
        <IdeaRow
          key={idea.id}
          idea={idea}
          storeKey={cardKey(messageId, toolCallId, idea.id)}
          rank={ranked ? i + 1 : undefined}
          best={i === 0 && ideas.length > 1 && (idea.score ?? 0) >= 45}
          running={runningFrom(idea, starts.strategies)}
          error={starts.errors[idea.id]}
          starting={starts.startingOf(idea.id)}
          onStart={(paper) => starts.start(idea.id, paper)}
          pick={{ messageId, toolCallId, ideaId: idea.id }}
        />
      ))}
    </ul>
  )
}

/** Each scanned market's trend and price, when no setup was found. */
function ScannedList({ scanned }: { scanned: IdeasAnswer["scanned"] }) {
  return (
    <ul className="flex flex-col divide-y divide-border/60">
      {scanned.map((s) => (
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
  )
}

const FOOTER = "Scores rate the setup, not the chance it wins · before fees"

/** The ideas from one scan, best scored first; or, with none, what each market is doing. */
export function IdeasCard({
  ideas: answer,
  messageId,
  toolCallId,
}: {
  ideas: IdeasAnswer
  messageId: string
  toolCallId: string
}) {
  const name = answer.venueName ?? answer.venue
  return (
    <Panel
      venue={answer.venue}
      title={`Trade ideas · ${name} · ${answer.interval} candles`}
      aside={<span>{answer.ideas.length ? `${answer.ideas.length} found · best first` : "None near the price"}</span>}
      footer={
        <>
          <span>{FOOTER}</span>
          {answer.ideas.length > 0 && (
            <AutomateButton what={`finding ideas like these on ${[...new Set(answer.ideas.map((i) => i.market))].join(", ")}`} />
          )}
          <PanelLink kind="strategies" href="/apps/trading_strategies">Strategies</PanelLink>
        </>
      }
    >
      {answer.ideas.length ? (
        <IdeaList ideas={answer.ideas} messageId={messageId} toolCallId={toolCallId} />
      ) : (
        <ScannedList scanned={answer.scanned} />
      )}
    </Panel>
  )
}

const LEAN = {
  up: "Most markets are rising",
  down: "Most markets are falling",
  mixed: "No clear direction",
} as const

/** A section's heading inside the brief. */
function Section({ title, aside }: { title: string; aside?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-border/60 px-4 pt-3 pb-1 first:border-t-0">
      <h3 className="t-caption tracking-wide text-g-3 uppercase">{title}</h3>
      {aside && <span className="t-meta text-g-3">{aside}</span>}
    </div>
  )
}

/** The market's mood: its lean in words, BTC's day, and the trends as one bar (green up, grey sideways, red down). */
function Mood({ mood }: { mood: OpportunitiesAnswer["mood"] }) {
  const total = mood.up + mood.down + mood.sideways || 1
  const btcChange = mood.btc?.change24hPercent
  return (
    <div className="flex flex-col gap-2.5 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="t-body-strong text-g-1">{LEAN[mood.lean]}</span>
        {mood.btc && (
          <span className="t-meta text-g-3 tabular-nums">
            BTC <span className="text-g-1">${priceText(mood.btc.price)}</span>
            {typeof btcChange === "number" && (
              <span className={cn("ml-1.5 font-medium", btcChange > 0 ? "text-(--g-st-done-text)" : btcChange < 0 ? "text-(--g-danger)" : "")}>
                {btcChange > 0 ? "+" : ""}
                {btcChange}% today
              </span>
            )}
          </span>
        )}
      </div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {mood.up > 0 && <span className="bg-(--g-st-done)" style={{ width: `${(mood.up / total) * 100}%` }} />}
        {mood.sideways > 0 && <span className="bg-foreground/15" style={{ width: `${(mood.sideways / total) * 100}%` }} />}
        {mood.down > 0 && <span className="bg-(--g-danger)" style={{ width: `${(mood.down / total) * 100}%` }} />}
      </div>
      <div className="flex gap-4 t-meta text-g-3 tabular-nums">
        <span>
          <span className="font-semibold text-(--g-st-done-text)">{mood.up}</span> trending up
        </span>
        <span>
          <span className="font-semibold text-g-1">{mood.sideways}</span> sideways
        </span>
        <span>
          <span className="font-semibold text-(--g-danger)">{mood.down}</span> trending down
        </span>
        <span className="ml-auto">of {mood.scanned} busiest markets</span>
      </div>
    </div>
  )
}

/** Markets worth a look: the day's move, funding, and why. */
function WatchList({ watch }: { watch: Watch[] }) {
  return (
    <ul className="flex flex-col divide-y divide-border/60">
      {watch.map((w) => (
        <li key={w.market} className="flex items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <MarketName market={w.market} className="t-body-strong text-g-1" />
            <span className="truncate t-meta text-g-3">{w.why.join(" · ")}</span>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
            <span className="t-body-strong text-g-1">${priceText(w.price)}</span>
            <span
              className={cn(
                "t-meta font-medium",
                w.change24hPercent > 0 ? "text-(--g-st-done-text)" : w.change24hPercent < 0 ? "text-(--g-danger)" : "text-g-3",
              )}
            >
              {w.change24hPercent > 0 ? "+" : ""}
              {w.change24hPercent}%
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** The morning brief: the market's mood, the top opportunities to start, and markets worth watching. */
export function OpportunitiesCard({
  brief,
  messageId,
  toolCallId,
}: {
  brief: OpportunitiesAnswer
  messageId: string
  toolCallId: string
}) {
  const name = brief.venueName ?? brief.venue
  const when = new Date(brief.at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
  return (
    <Panel
      venue={brief.venue}
      title={`Opportunities · ${name}${brief.focus?.length ? ` · ${brief.focus.join(", ")}` : ""} · ${brief.interval} candles`}
      aside={<span>{when}</span>}
      footer={
        <>
          <span>{FOOTER}</span>
          <AutomateButton what="this opportunities brief, every morning" />
          <PanelLink kind="strategies" href="/apps/trading_strategies">Strategies</PanelLink>
        </>
      }
    >
      {brief.focus?.length ? (
        <>
          <Section title={brief.focus.length > 1 ? "Their trends" : "Its trend"} />
          <ScannedList scanned={brief.scanned} />
        </>
      ) : (
        <>
          <Section title="Market mood" />
          <Mood mood={brief.mood} />
        </>
      )}
      <Section
        title="Top opportunities"
        aside={brief.ideas.length ? "best first" : undefined}
      />
      {brief.ideas.length ? (
        <IdeaList ideas={brief.ideas} messageId={messageId} toolCallId={toolCallId} ranked />
      ) : (
        <p className="px-4 pt-1 pb-4 t-side text-g-3">No setups near the price right now. Try another interval, or check back later.</p>
      )}
      {brief.watch.length > 0 && (
        <>
          <Section title="Worth watching" />
          <WatchList watch={brief.watch} />
        </>
      )}
    </Panel>
  )
}
