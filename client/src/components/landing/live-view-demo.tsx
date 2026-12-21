"use client"

import * as React from "react"

import { SessionConstellation } from "@/components/team/session-constellation"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import type { SessionProposal, SessionTrade, SessionWatch, TradingSession } from "@/lib/api/types"

/** How long each beat of the story lasts. */
const BEAT_MS = 2600
/** The story: eight beats, then again (the balance keeps what it made). */
const BEATS = 8
const BUDGET = 500

const CREW = [
  { id: "demo-tiko", name: "tiko", role: "scout" as const },
  { id: "demo-koko", name: "koko", role: "analyst" as const },
  { id: "demo-boki", name: "boki", role: "risk" as const },
  { id: "demo-mak", name: "mak", role: "trader" as const },
]
/** Who's writing in the chat on each beat. */
const WRITER = ["tiko", "mak", "boki", "koko", "boki", "mak", "boki", "koko"]
/** What a round makes on each beat, by its end: a win on SOL, a stop on ETH. */
const MADE = [0, 0, 1.2, 2.6, 5.4, 12.4, 8.3, 8.3]
const ROUND = 8.3

const iso = (ms: number) => new Date(ms).toISOString()

function trade(over: Partial<SessionTrade> & Pick<SessionTrade, "id" | "market" | "side" | "status">): SessionTrade {
  return {
    size: 1,
    leverage: 3,
    marginUsd: 100,
    entryPrice: 100,
    exitPrice: null,
    price: 100,
    stopLoss: 95,
    takeProfit: null,
    pnlUsd: 0,
    feesUsd: 0.06,
    closedBy: null,
    reason: null,
    agent: { id: "demo-mak", name: "mak" },
    openedAt: iso(Date.now()),
    closedAt: null,
    ...over,
  }
}

function proposal(over: Partial<SessionProposal> & Pick<SessionProposal, "id" | "market" | "status">): SessionProposal {
  return {
    side: "long",
    marginUsd: 100,
    leverage: 3,
    stopLoss: null,
    takeProfit: null,
    reason: "",
    by: "mak",
    reviewer: null,
    reviewNote: null,
    createdAt: iso(Date.now()),
    decidedAt: null,
    ...over,
  }
}

/**
 * The session as it stands on beat `k`: a scout scanning, an analyst's
 * watch, a trade proposed, reviewed, opened, banked or stopped. A story
 * for the front page, told with the live view's own picture.
 */
function sessionAt(k: number, startedAt: number): TradingSession {
  const round = Math.floor(k / BEATS)
  const beat = k % BEATS
  const at = (b: number) => startedAt + (round * BEATS + b) * BEAT_MS
  const id = (name: string) => `${name}-${round}`
  const trades: SessionTrade[] = []
  const proposals: SessionProposal[] = []
  const watches: SessionWatch[] = []

  // Last round's two, closed: what the panel's happenings start from.
  if (round > 0) {
    const last = (b: number) => startedAt + ((round - 1) * BEATS + b) * BEAT_MS
    trades.push(
      trade({ id: `sol-${round - 1}`, market: "SOL", side: "long", status: "closed", pnlUsd: 12.4, closedBy: "take_profit", closedAt: iso(last(5)) }),
      trade({ id: `eth-${round - 1}`, market: "ETH", side: "long", status: "closed", pnlUsd: -4.1, closedBy: "stop_loss", closedAt: iso(last(6)) }),
    )
  }
  watches.push({
    id: id("w-eth"),
    market: "ETH",
    trigger: "above",
    price: 3480,
    side: "long",
    note: "",
    status: beat >= 3 ? "triggered" : "watching",
    by: "koko",
    triggeredAt: beat >= 3 ? iso(at(3)) : null,
  })
  if (beat >= 7)
    watches.push({ id: id("w-btc"), market: "BTC", trigger: "below", price: 96500, side: "long", note: "", status: "watching", by: "koko", triggeredAt: null })
  if (beat >= 1)
    proposals.push(
      proposal({
        id: id("p-sol"),
        market: "SOL",
        status: beat >= 2 ? "approved" : "pending",
        reviewer: beat >= 2 ? "boki" : null,
        decidedAt: beat >= 2 ? iso(at(2)) : null,
      }),
    )
  if (beat >= 3)
    proposals.unshift(
      proposal({
        id: id("p-eth"),
        market: "ETH",
        status: beat >= 4 ? "approved" : "pending",
        reviewer: beat >= 4 ? "boki" : null,
        decidedAt: beat >= 4 ? iso(at(4)) : null,
      }),
    )
  if (beat >= 2)
    trades.unshift(
      beat >= 5
        ? trade({ id: id("sol"), market: "SOL", side: "long", status: "closed", pnlUsd: 12.4, closedBy: "take_profit", closedAt: iso(at(5)) })
        : trade({ id: id("sol"), market: "SOL", side: "long", status: "open", pnlUsd: [0, 0, 1.2, 2.6, 4.8][beat], price: 100 + beat }),
    )
  if (beat >= 4)
    trades.unshift(
      beat >= 6
        ? trade({ id: id("eth"), market: "ETH", side: "long", status: "closed", pnlUsd: -4.1, closedBy: "stop_loss", closedAt: iso(at(6)) })
        : trade({ id: id("eth"), market: "ETH", side: "long", status: "open", pnlUsd: 0.6, price: 100.4 }),
    )

  const open = trades.filter((t) => t.status === "open")
  const unrealised = open.reduce((sum, t) => sum + (t.pnlUsd ?? 0), 0)
  const realised = round * ROUND + (beat >= 6 ? ROUND : beat >= 5 ? 12.4 : 0)
  const wins = round + (beat >= 5 ? 1 : 0)
  const losses = round + (beat >= 6 ? 1 : 0)
  const equity = BUDGET + realised + unrealised
  const points = Array.from({ length: Math.min(k + 1, 40) }, (_, i) => {
    const step = k - Math.min(k, 39) + i
    return { at: iso(startedAt + step * BEAT_MS), equityUsd: BUDGET + Math.floor(step / BEATS) * ROUND + MADE[step % BEATS] }
  })

  return {
    id: "demo",
    mode: "paper",
    status: "running",
    endReason: null,
    pausedAt: null,
    funding: null,
    budgetUsd: BUDGET,
    rules: {
      markets: ["BTC", "ETH", "SOL", "HYPE", "DOGE", "xyz:GOLD"],
      maxLeverage: 3,
      stopLossPercent: 18,
      maxOpenPositions: 2,
      maxTradePercent: 35,
      maxDrawdownPercent: 25,
      riskLevel: 50,
    },
    roundMinutes: 10,
    rounds: k,
    startedAt: iso(startedAt - 40 * 60_000),
    endsAt: iso(startedAt + 6 * 3_600_000),
    endedAt: null,
    nextRoundAt: null,
    members: CREW.map((m) => ({ ...m, brief: "" })),
    proposals,
    watches,
    book: {
      budgetUsd: BUDGET,
      cashUsd: BUDGET + realised - open.length * 100,
      equityUsd: equity,
      realisedPnlUsd: realised,
      unrealisedPnlUsd: unrealised,
      totalPnlUsd: realised + unrealised,
      feesUsd: 0,
      marginUsedUsd: open.length * 100,
      availableUsd: BUDGET + realised - open.length * 100,
      open: open.length,
      closed: wins + losses,
      wins,
      losses,
      volumeUsd: 0,
    },
    trades,
    equity: points,
  }
}

const AVATARS = Object.fromEntries(CREW.map((m) => [m.name, null]))

/**
 * The front page's live view: a paper session told as a story, in the
 * app's own live-view picture (the particles, the crew round the brain,
 * a surge when one of them speaks). Still for people who ask for less motion.
 */
export function LiveViewDemo() {
  const still = useReducedMotion()
  // The clock is read in the browser only (the page is prerendered without one).
  const [startedAt, setStartedAt] = React.useState<number | null>(null)
  const [k, setK] = React.useState(0)
  React.useEffect(() => {
    const start = setTimeout(() => setStartedAt(Date.now()), 0)
    if (still) return () => clearTimeout(start)
    const timer = setInterval(() => setK((n) => n + 1), BEAT_MS)
    return () => {
      clearTimeout(start)
      clearInterval(timer)
    }
  }, [still])
  const session = React.useMemo(() => (startedAt === null ? null : sessionAt(k, startedAt)), [k, startedAt])
  const writing = React.useMemo(() => ({ name: WRITER[k % BEATS], messageId: `beat-${k}` }), [k])
  return (
    <div className="flex h-[560px] w-full flex-col sm:h-[640px]">
      {session && (
        <SessionConstellation session={session} groupName="Momentum crew" avatars={AVATARS} writing={still ? null : writing} />
      )}
    </div>
  )
}
