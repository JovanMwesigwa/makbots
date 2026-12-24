"use client"

import * as React from "react"

import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { BrandMark } from "@/components/brand-mark"
import { span, useNow } from "@/components/team/use-trading-session"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import type { SessionRole, TradingSession } from "@/lib/api/types"
import { cn } from "@/lib/utils"

type RGB = readonly [number, number, number]

/** Each role's colours: the first of a role gets the first, a second one the next. */
const ROLE_COLORS: Record<SessionRole, RGB[]> = {
  scout: [
    [96, 165, 250],
    [56, 189, 248],
  ],
  analyst: [
    [192, 132, 252],
    [244, 114, 182],
  ],
  risk: [
    [248, 113, 113],
    [251, 146, 60],
  ],
  trader: [
    [52, 211, 153],
    [250, 204, 21],
    [45, 212, 191],
  ],
}

const rgb = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
const short = (market: string) => market.replace(/^[^:]*:/, "")
const money = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (n: number) => `${n < 0 ? "−" : "+"}${money(n)}`

type Agent = { id: string; name: string; role: SessionRole; color: RGB; status: string; avatar: string | null }

/** What each agent is on now, in a few words, from what the session holds. */
function agentsOf(session: TradingSession, avatars: Record<string, string | null>): Agent[] {
  const ended = session.status === "ended"
  const seen: Partial<Record<SessionRole, number>> = {}
  const pending = session.proposals.filter((p) => p.status === "pending")
  const recent = Date.now() - 10 * 60_000
  return session.members.map((m) => {
    const n = seen[m.role] ?? 0
    seen[m.role] = n + 1
    const palette = ROLE_COLORS[m.role]
    const color = palette[n % palette.length]
    let status: string
    if (ended) status = "done"
    else if (m.role === "trader") {
      const mine = pending.find((p) => p.by === m.name)
      const holding = session.trades.find((t) => t.status === "open" && t.agent?.name === m.name)
      status = mine
        ? `proposed ${short(mine.market)} ${mine.side}`
        : holding
          ? `holding ${short(holding.market)} ${holding.side}`
          : "looking for a setup"
    } else if (m.role === "risk") {
      const decided = session.proposals.find(
        (p) => p.reviewer === m.name && p.decidedAt && new Date(p.decidedAt).getTime() > recent,
      )
      status = pending[0]
        ? `reviewing ${short(pending[0].market)}`
        : decided
          ? `${decided.status === "rejected" ? "rejected" : "approved"} ${short(decided.market)}`
          : `stop ${session.rules.stopLossPercent}%`
    } else if (m.role === "analyst") {
      const watches = session.watches.filter((w) => w.status === "watching" && w.by === m.name)
      status =
        watches.length === 1
          ? `watching ${short(watches[0].market)} ${watches[0].trigger === "above" ? ">" : "<"} ${watches[0].price.toLocaleString("en-US")}`
          : watches.length
            ? `${watches.length} watches set`
            : "reading charts"
    } else {
      const markets = session.rules.markets.length
      status = markets ? `scanning ${markets} ${markets === 1 ? "market" : "markets"}` : "scanning"
    }
    return { id: m.id, name: m.name, role: m.role, color, status, avatar: avatars[m.name] ?? null }
  })
}

/** The worst fall from a high, in percent, over the balance's history. */
function maxDrawdown(points: TradingSession["equity"], budget: number) {
  let peak = budget
  let worst = 0
  for (const p of points) {
    peak = Math.max(peak, p.equityUsd)
    if (peak > 0) worst = Math.max(worst, ((peak - p.equityUsd) / peak) * 100)
  }
  return worst
}

type Happening = { id: string; at: number; text: string; tone: "up" | "down" | "plain" }

/** The latest things that happened: trades closed, decisions, watches that went off. */
function happenings(session: TradingSession): Happening[] {
  const list: Happening[] = []
  for (const t of session.trades) {
    if (t.status !== "closed" || !t.closedAt || t.pnlUsd === null) continue
    const word = t.pnlUsd >= 0 ? "BANKED" : t.closedBy === "stop_loss" ? "STOP" : "CLOSED"
    list.push({
      id: `t${t.id}`,
      at: new Date(t.closedAt).getTime(),
      text: `${word} ${signed(t.pnlUsd)} · ${short(t.market)}`,
      tone: t.pnlUsd >= 0 ? "up" : "down",
    })
  }
  for (const p of session.proposals) {
    if (!p.decidedAt || (p.status !== "approved" && p.status !== "rejected")) continue
    list.push({
      id: `p${p.id}`,
      at: new Date(p.decidedAt).getTime(),
      text: `${p.status === "approved" ? "APPROVED" : "REJECTED"} ${short(p.market)} ${p.side}`,
      tone: p.status === "approved" ? "up" : "plain",
    })
  }
  for (const w of session.watches) {
    if (w.status !== "triggered" || !w.triggeredAt) continue
    list.push({ id: `w${w.id}`, at: new Date(w.triggeredAt).getTime(), text: `HIT ${short(w.market)} ${w.price}`, tone: "plain" })
  }
  return list.sort((a, b) => b.at - a.at).slice(0, 4)
}

/** A number that eases to its new value instead of jumping. */
function useEased(value: number, still: boolean) {
  const [shown, setShown] = React.useState(value)
  const from = React.useRef(value)
  React.useEffect(() => {
    if (still) return
    const start = from.current
    const began = performance.now()
    let frame = 0
    const step = (now: number) => {
      const k = Math.min(1, (now - began) / 900)
      const v = start + (value - start) * (1 - Math.pow(1 - k, 3))
      from.current = v
      setShown(v)
      if (k < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value, still])
  return still ? value : shown
}

/** The clock, every second. */
function useClock() {
  const [now, setNow] = React.useState(() => new Date())
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

/**
 * The trading session as a live picture: the crew around one brain, a
 * cloud of particles, lines carrying signals in, the session's time as a
 * ring, and what just happened floating up beside it. Real session data
 * only; it moves with the session (read again every 15 s).
 */
export function SessionConstellation({
  session,
  groupName,
  avatars,
  chatOpen,
  onToggleChat,
  writing,
  controls,
}: {
  session: TradingSession
  groupName: string
  /** Each member's character, by name. */
  avatars: Record<string, string | null>
  chatOpen?: boolean
  /** Hides or shows the chat beside it; without it (the front page's preview), no button. */
  onToggleChat?: () => void
  /** The agent writing in the chat now, by name (each reply its own id). */
  writing: { name: string; messageId: string } | null
  /** Pause or continue, and stop: on the top bar, left of the chat's toggle. */
  controls?: React.ReactNode
}) {
  const still = useReducedMotion()
  const now = useNow()
  const clock = useClock()
  const agents = React.useMemo(() => agentsOf(session, avatars), [session, avatars])
  const events = React.useMemo(() => happenings(session), [session])
  const running = session.status !== "ended"
  // Paused: it rests (no signals, no ripples) and the clock stands still.
  const paused = session.status === "paused"
  const { book } = session

  const started = new Date(session.startedAt).getTime()
  const ends = new Date(session.endedAt ?? session.endsAt).getTime()
  // While paused, time stands where it stopped.
  const at = paused && session.pausedAt ? new Date(session.pausedAt).getTime() : now
  const progress = running ? Math.min(1, Math.max(0, (at - started) / Math.max(1, ends - started))) : 1
  const closed = book.wins + book.losses
  const notional = session.trades
    .filter((t) => t.status === "open")
    .reduce((sum, t) => sum + t.size * (t.price ?? t.entryPrice), 0)

  const balance = useEased(book.equityUsd, still)
  const pnl = useEased(book.totalPnlUsd, still)
  const winRate = useEased(closed ? (book.wins / closed) * 100 : 0, still)
  const drawdown = useEased(maxDrawdown(session.equity, session.budgetUsd), still)
  const exposure = useEased(book.equityUsd > 0 ? (notional / book.equityUsd) * 100 : 0, still)

  // The markets, with how each open position is doing.
  const tape = React.useMemo(() => {
    const markets = [...new Set([...session.rules.markets, ...session.trades.filter((t) => t.status === "open").map((t) => t.market)])]
    return markets.map((market) => {
      const open = session.trades.find((t) => t.status === "open" && t.market === market)
      const percent = open && open.pnlUsd !== null && open.marginUsd > 0 ? (open.pnlUsd / open.marginUsd) * 100 : null
      return { market, open, percent }
    })
  }, [session])
  // Enough of them for each half of the ticker to fill a wide window.
  const tapeLoop = React.useMemo(
    () => Array.from({ length: Math.max(1, Math.ceil(12 / Math.max(tape.length, 1))) }, () => tape).flat(),
    [tape],
  )

  return (
    <div className="relative m-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[#07070d] text-white/90 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]">
      {/* The top bar: who, live, and the numbers. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 px-5 pt-4 pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white">
            <BrandMark className="size-7" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-white">
              {groupName} <span className="font-normal text-white/40">/ session</span>
            </p>
            <p className="flex items-center gap-2 font-mono text-[11px] tracking-wide text-white/45">
              {paused ? (
                <span className="text-white/80">PAUSED</span>
              ) : running ? (
                <>
                  <span className="relative flex size-1.5">
                    <span className="absolute inline-flex size-full rounded-full bg-red-400 opacity-70 motion-safe:animate-ping" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-red-400" />
                  </span>
                  <span className="text-white/80">LIVE</span>
                  <span className="tabular-nums">{clock.toLocaleTimeString("en-GB")}</span>
                </>
              ) : (
                <span className="text-white/70">ENDED</span>
              )}
              <span>
                · {agents.length} agents · {closed} closed · {book.open} open
              </span>
            </p>
          </div>
        </div>
        <dl className="ml-auto flex flex-wrap gap-x-6 gap-y-2">
          <Stat label="Balance" value={money(balance)} />
          <Stat label="PnL" value={signed(pnl)} tone={pnl > 0.004 ? "up" : pnl < -0.004 ? "down" : "plain"} />
          <Stat label="Win rate" value={`${winRate.toFixed(1)}%`} />
          <Stat label="DD max" value={`${drawdown.toFixed(1)}%`} tone={drawdown > 0.05 ? "down" : "plain"} />
          <Stat label="Exposure" value={`${exposure.toFixed(1)}%`} tone="violet" />
        </dl>
        {controls}
        {onToggleChat && (
          <PanelToggle label={chatOpen ? "Hide the chat" : "Show the chat"} onClick={onToggleChat}>
            {chatOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
          </PanelToggle>
        )}
      </div>

      {tape.length > 0 && (
        // A ticker: the markets go round without end, the list twice over so it joins up (stops under the pointer).
        <div className="group/tape relative flex shrink-0 overflow-hidden border-y border-white/[0.05] py-2 font-mono text-[12px] [mask-image:linear-gradient(to_right,transparent,black_4%,black_96%,transparent)]">
          {[0, 1].map((half) => (
            <div
              key={half}
              aria-hidden={half === 1 || undefined}
              className="flex shrink-0 animate-[tape-run_var(--tape-time)_linear_infinite] gap-8 pr-8 group-hover/tape:[animation-play-state:paused] motion-reduce:animate-none"
              style={{ "--tape-time": `${Math.max(20, tapeLoop.length * 3)}s` } as React.CSSProperties}
            >
              {tapeLoop.map(({ market, open, percent }, copy) => (
                <span key={`${copy}:${market}`} className="flex shrink-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ background: rgb(marketColor(market)), boxShadow: `0 0 8px ${rgb(marketColor(market), 0.8)}` }}
                  />
                  <span className="font-semibold text-white/90">{short(market)}</span>
                  {open ? (
                    <>
                      <span className="text-white/55">
                        {open.side} {open.leverage}x
                      </span>
                      {percent !== null && (
                        <span className={percent >= 0 ? "text-emerald-400" : "text-red-400"}>
                          {percent >= 0 ? "+" : "−"}
                          {Math.abs(percent).toFixed(1)}%
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-white/35">watching</span>
                  )}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}

      <Constellation agents={agents} progress={progress} latest={events[0] ?? null} writing={writing} still={still} paused={paused}>
        {/* What just happened, newest on top. */}
        <ol className="pointer-events-none absolute top-4 right-4 flex w-52 flex-col items-end gap-1.5">
          {events.map((e) => (
            <li
              key={e.id}
              className={cn(
                "rounded-md border px-2 py-1 font-mono text-[11px] backdrop-blur-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-500",
                e.tone === "up" && "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
                e.tone === "down" && "border-red-400/30 bg-red-400/10 text-red-300",
                e.tone === "plain" && "border-white/10 bg-white/[0.04] text-white/70",
              )}
            >
              {e.text}
            </li>
          ))}
        </ol>

        <div className="pointer-events-none absolute right-4 bottom-3 flex flex-col items-end">
          <span className="font-mono text-[11px] tracking-[0.2em] text-white/45">{running ? "TIME LEFT" : "SESSION"}</span>
          <span className="font-mono text-2xl font-semibold text-white tabular-nums">
            {running ? span(ends - at) : "ended"}
          </span>
        </div>
      </Constellation>
    </div>
  )
}

/** A small round button on the dark picture: hides or shows the chat beside it. */
function PanelToggle({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            onClick={onClick}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-white/50 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/30 [&_svg]:size-4"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A steady colour per market, from its name. */
function marketColor(market: string): RGB {
  const all = Object.values(ROLE_COLORS).flat()
  let h = 0
  for (const ch of market) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return all[h % all.length]
}

function Stat({ label, value, tone = "plain" }: { label: string; value: string; tone?: "up" | "down" | "plain" | "violet" }) {
  return (
    <div className="flex flex-col">
      <dt className="font-mono text-[10px] tracking-[0.14em] text-white/40 uppercase">{label}</dt>
      <dd
        className={cn(
          "text-lg font-semibold tabular-nums",
          tone === "up" && "text-emerald-400",
          tone === "down" && "text-red-400",
          tone === "violet" && "text-violet-300",
          tone === "plain" && "text-white",
        )}
      >
        {value}
      </dd>
    </div>
  )
}

type Particle = { theta: number; phi: number; r: number; size: number; color: RGB | null; twinkle: number }
type Ripple = { x: number; y: number; born: number; color: RGB; strength: number }

/** How long a ripple runs, in seconds. */
const RIPPLE_LIFE = 3.4
const BACKDROP: RGB = [7, 7, 13]
/** `hover` when the pointer is on the brain. */
const BRAIN = -2

/** Where each agent sits now: round an ellipse, drifting slowly round it and swaying. */
function placeOf(i: number, count: number, w: number, h: number, t: number) {
  const n = Math.max(count, 1)
  const angle = -Math.PI / 2 + Math.PI / n + (i / n) * Math.PI * 2 + Math.sin(t * 0.07) * 0.35
  const rx = Math.min(w * 0.36, h * 0.62)
  const ry = h * 0.36
  return {
    x: w / 2 + Math.cos(angle) * rx + Math.sin(t * 0.9 + i * 1.7) * 10,
    y: h / 2 + Math.sin(angle) * ry + Math.cos(t * 1.1 + i * 1.3) * 10,
  }
}

/** A point on the bending line from an agent in to the brain (k from 0 at the agent to 1). */
function along(x: number, y: number, cx: number, cy: number, bend: number, k: number) {
  const mx = (x + cx) / 2
  const my = (y + cy) / 2
  const len = Math.hypot(cx - x, cy - y) || 1
  const qx = mx + (-(cy - y) / len) * bend
  const qy = my + ((cx - x) / len) * bend
  const u = 1 - k
  return { x: u * u * x + 2 * u * k * qx + k * k * cx, y: u * u * y + 2 * u * k * qy + k * k * cy, qx, qy }
}

/**
 * The picture itself: a canvas for the particles, lines, glows and ring,
 * and the agents' names over it (moved with the canvas, without React).
 * It moves like water: the cloud swells in waves, drops ripple out from
 * the brain (and from an agent when it's on something new), and
 * everything leaves a short trail.
 */
function Constellation({
  agents,
  progress,
  latest,
  writing,
  still,
  paused,
  children,
}: {
  agents: Agent[]
  progress: number
  /** The newest happening: a new one sends a ripple out in its colour. */
  latest: Happening | null
  /** Who's writing in the chat: they surge, as if clicked, and again while they write. */
  writing: { name: string; messageId: string } | null
  still: boolean
  /**
   * The session is paused: it rests. The crew still drifts and the cloud
   * turns, slower, but no signals run in, no ripples go out, and nothing
   * new sets anyone off.
   */
  paused: boolean
  children: React.ReactNode
}) {
  const box = React.useRef<HTMLDivElement>(null)
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const labels = React.useRef<(HTMLDivElement | null)[]>([])
  const faces = React.useRef<(HTMLDivElement | null)[]>([])
  const brain = React.useRef<HTMLDivElement>(null)
  // Read by the drawing loop, so new data doesn't restart it.
  const live = React.useRef({ agents, progress, latest, writing, paused })
  // Without motion nothing loops: new data draws once.
  const redraw = React.useRef<(() => void) | null>(null)
  React.useEffect(() => {
    live.current = { agents, progress, latest, writing, paused }
    redraw.current?.()
  }, [agents, progress, latest, writing, paused])

  React.useEffect(() => {
    const el = box.current
    const cv = canvas.current
    const ctx = cv?.getContext("2d")
    if (!el || !cv || !ctx) return

    let w = 0
    let h = 0
    let particles: Particle[] = []
    let ripples: Ripple[] = []
    let nextDrop = 0
    let lastEvent: string | null | undefined
    // The pointer: where it is, a press in progress, and what it set going.
    const mouse = { x: 0, y: 0, inside: false }
    let press: { x: number; y: number; lastX: number; lastY: number; moved: boolean } | null = null
    let hover = -1 // an agent's index, BRAIN, or -1
    let spin = 0 // extra turn from a drag or a click, easing off
    let lean = 0 // extra tilt from a drag, easing back
    let turn = 0
    let lastMs = 0
    let brainKick = -10
    let sparks: { x: number; y: number; vx: number; vy: number; born: number; color: RGB }[] = []
    const surges = new Map<number, number>() // agent index → when it was clicked
    const later: { at: number; run: () => void }[] = []
    let spots: { x: number; y: number }[] = []
    let now = 0
    let writer: { key: string; next: number } | null = null
    const statuses = new Map<string, string>()
    const all = Object.values(ROLE_COLORS).flat()
    const seed = (count: number) =>
      Array.from({ length: count }, () => {
        // Denser towards the shell, like a lit sphere.
        const r = 1 - Math.pow(Math.random(), 2.4) * 0.55
        return {
          theta: Math.random() * Math.PI * 2,
          phi: Math.acos(2 * Math.random() - 1),
          r,
          size: 0.6 + Math.random() * 1.3,
          color: Math.random() < 0.16 ? all[Math.floor(Math.random() * all.length)] : null,
          twinkle: Math.random() * Math.PI * 2,
        }
      })

    const resize = () => {
      const rect = el.getBoundingClientRect()
      w = rect.width
      h = rect.height
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(h * dpr)
      cv.style.width = `${w}px`
      cv.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      particles = seed(Math.round(Math.min(1100, Math.max(300, (w * h) / 480))))
      if (still) draw(0)
    }

    const draw = (ms: number) => {
      const t = still ? 0 : ms / 1000
      const dt = lastMs ? Math.min(0.05, (ms - lastMs) / 1000) : 0
      lastMs = ms
      now = t
      const { agents, progress, latest, writing, paused } = live.current
      const cx = w / 2
      const cy = h / 2
      const R = Math.min(w * 0.24, h * 0.3)

      // A see-through backdrop each frame leaves the last few behind: trails.
      ctx.fillStyle = rgb(BACKDROP, still ? 1 : 0.2)
      ctx.fillRect(0, 0, w, h)

      if (!still) {
        // A drop now and then, a bigger one in its colour for something new.
        if (!paused && t > nextDrop) {
          ripples.push({ x: cx, y: cy, born: t, color: [170, 150, 255], strength: 1 })
          nextDrop = t + 2.2 + Math.random() * 1.6
        }
        if (latest?.id !== lastEvent) {
          if (lastEvent !== undefined && latest && !paused) {
            const color: RGB = latest.tone === "up" ? [52, 211, 153] : latest.tone === "down" ? [248, 113, 113] : [230, 230, 255]
            ripples.push({ x: cx, y: cy, born: t, color, strength: 2.2 })
          }
          lastEvent = latest?.id ?? null
        }
        agents.forEach((a, i) => {
          const before = statuses.get(a.id)
          if (before !== undefined && before !== a.status && !paused) surge(i)
          statuses.set(a.id, a.status)
        })
        ripples = ripples.filter((r) => t - r.born < RIPPLE_LIFE)
        for (let i = later.length - 1; i >= 0; i--) {
          if (later[i].at <= t) {
            later[i].run()
            later.splice(i, 1)
          }
        }
        // Whoever is writing surges when they start, and again every few seconds while they write.
        const who = writing ? agents.findIndex((a) => a.name === writing.name) : -1
        if (who < 0 || !writing || paused) writer = null
        else {
          const key = `${writing.messageId}:${who}`
          if (writer?.key !== key) writer = { key, next: t }
          if (t >= writer.next) {
            surge(who)
            writer.next = t + 2.6
          }
        }
        spin *= Math.pow(0.25, dt)
        lean *= Math.pow(0.3, dt)
      }
      turn += ((paused ? 0.05 : 0.16) + spin) * dt
      spots = agents.map((_, i) => placeOf(i, agents.length, w, h, t))
      // What's under the pointer: an agent, the brain, or nothing.
      hover = -1
      if (mouse.inside && !press?.moved) {
        spots.forEach((p, i) => {
          if (Math.hypot(p.x - mouse.x, p.y - mouse.y) < 26) hover = i
        })
        if (hover === -1 && Math.hypot(cx - mouse.x, cy - mouse.y) < 34) hover = BRAIN
      }
      el.style.cursor = press?.moved ? "grabbing" : hover !== -1 ? "pointer" : "grab"
      const speed = R * 0.85

      // The brain's glow, breathing.
      const kick = Math.exp(-(t - brainKick) * 4)
      const breath = 1 + 0.12 * Math.sin(t * (paused ? 0.5 : 1.4)) + kick * 0.5 + (hover === BRAIN ? 0.15 : 0)
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.3 * breath)
      glow.addColorStop(0, `rgba(150,130,255,${still ? 0.3 : 0.09})`)
      glow.addColorStop(0.45, `rgba(90,80,200,${still ? 0.14 : 0.04})`)
      glow.addColorStop(1, "rgba(40,30,90,0)")
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(cx, cy, R * 1.3 * breath, 0, Math.PI * 2)
      ctx.fill()

      // The ripples' rings.
      for (const r of ripples) {
        const age = t - r.born
        const fade = 1 - age / RIPPLE_LIFE
        ctx.strokeStyle = rgb(r.color, Math.min(0.5, 0.16 * r.strength) * fade)
        ctx.lineWidth = 1.2 + r.strength
        ctx.beginPath()
        ctx.arc(r.x, r.y, age * speed, 0, Math.PI * 2)
        ctx.stroke()
      }

      // The ring: faint all round, lit for the time gone with a gleam running along it.
      const ring = R * 1.32
      ctx.lineWidth = 2
      ctx.strokeStyle = "rgba(255,255,255,0.06)"
      ctx.beginPath()
      ctx.arc(cx, cy, ring, 0, Math.PI * 2)
      ctx.stroke()
      const start = Math.PI / 2
      const steps = 140
      const lit = Math.round(steps * progress)
      const gleam = ((t * 0.22) % 1) * (lit / steps)
      const colors = agents.length ? agents.map((a) => a.color) : all
      ctx.lineCap = "round"
      for (let s = 0; s < lit; s++) {
        const k = s / steps
        const c = colors[Math.floor(k * colors.length) % colors.length]
        const shine = Math.exp(-((k - gleam) ** 2) / 0.0015)
        ctx.lineWidth = 4 + 1.5 * Math.sin(t * 2 + k * 12) + shine * 3
        ctx.strokeStyle = rgb(c, 0.6 + shine * 0.4)
        ctx.shadowColor = rgb(c, 1)
        ctx.shadowBlur = 10 + shine * 18
        ctx.beginPath()
        ctx.arc(cx, cy, ring, start + k * Math.PI * 2, start + ((s + 1) / steps) * Math.PI * 2 + 0.002)
        ctx.stroke()
      }
      ctx.shadowBlur = 0
      ctx.lineCap = "butt"
      ctx.lineWidth = 1
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2 + t * 0.05
        const long = i % 4 === 0
        const reach = long ? 18 + 4 * Math.sin(t * 2 + i) : 12
        ctx.strokeStyle = `rgba(255,255,255,${long ? 0.18 : 0.08})`
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * (ring + 8), cy + Math.sin(a) * (ring + 8))
        ctx.lineTo(cx + Math.cos(a) * (ring + reach), cy + Math.sin(a) * (ring + reach))
        ctx.stroke()
      }

      // The cloud: turning, swelling in waves, pushed out where a ripple passes.
      const tilt = 0.35 + 0.18 * Math.sin(t * 0.25) + lean
      for (const p of particles) {
        const wave =
          Math.sin(3 * p.phi + t * 1.5) * Math.cos(2 * p.theta - t * 1.1) * 0.1 +
          Math.sin(5 * p.theta + 2 * p.phi - t * 2.2) * 0.045
        const r = p.r * (1 + wave)
        const sx = Math.sin(p.phi) * Math.cos(p.theta + turn)
        const sz = Math.sin(p.phi) * Math.sin(p.theta + turn)
        const sy = Math.cos(p.phi)
        const y = sy * Math.cos(tilt) - sz * Math.sin(tilt)
        const z = sy * Math.sin(tilt) + sz * Math.cos(tilt)
        let px = cx + sx * R * r
        let py = cy + y * R * r
        let crest = 0
        for (const rp of ripples) {
          const dx = px - rp.x
          const dy = py - rp.y
          const d = Math.hypot(dx, dy) || 1
          const age = t - rp.born
          const lift = Math.exp(-(((d - age * speed) / 20) ** 2)) * (1 - age / RIPPLE_LIFE) * rp.strength
          px += (dx / d) * lift * 12
          py += (dy / d) * lift * 12
          crest += lift
        }
        // The pointer parts the cloud like a hand in water, and lights it.
        if (mouse.inside && !still) {
          const dx = px - mouse.x
          const dy = py - mouse.y
          const d = Math.hypot(dx, dy) || 1
          if (d < 110) {
            const push = (1 - d / 110) ** 2
            px += (dx / d) * push * 30
            py += (dy / d) * push * 30
            crest += push * 0.8
          }
        }
        const depth = (z + 1) / 2
        const flicker = 0.6 + 0.4 * Math.sin(t * 2.4 + p.twinkle)
        const alpha = Math.min(1, (0.2 + depth * 0.7) * flicker + crest * 0.4)
        ctx.fillStyle = p.color ? rgb(p.color, alpha) : `rgba(235,235,255,${alpha})`
        const size = p.size * (0.6 + depth * 0.8) * (p.color ? 1.5 : 1) * (1 + crest * 0.6)
        ctx.fillRect(px - size / 2, py - size / 2, size, size)
      }

      // Agents: bending lines in to the brain with signals flowing along, a glow, a dot.
      agents.forEach((a, i) => {
        const { x, y } = spots[i]
        const lit = hover === i
        const surge = Math.max(0, 1 - (t - (surges.get(i) ?? -10)) / 1.6)
        const bend = Math.sin(t * 1.3 + i * 0.9) * 34
        const { qx, qy } = along(x, y, cx, cy, bend, 0)
        ctx.strokeStyle = rgb(a.color, still ? 0.2 : lit || surge ? 0.3 : 0.07)
        ctx.lineWidth = lit || surge ? 2 : 1.2
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.quadraticCurveTo(qx, qy, cx, cy)
        ctx.stroke()
        if (agents.length > 2) {
          const next = placeOf((i + 1) % agents.length, agents.length, w, h, t)
          ctx.strokeStyle = `rgba(255,255,255,${still ? 0.05 : 0.02})`
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(next.x, next.y)
          ctx.stroke()
        }
        if (!still && (!paused || surge)) {
          ctx.shadowColor = rgb(a.color, 1)
          ctx.shadowBlur = 10
          // Clicked: a rush of signals in. Hovered: a quicker flow.
          const count = surge ? 9 : 3
          const pace = surge ? 1.6 : lit ? 0.9 : 0.55
          for (let n = 0; n < count; n++) {
            const k = (t * pace + i * 0.37 + n / count) % 1
            const p = along(x, y, cx, cy, bend, k)
            ctx.fillStyle = rgb(a.color, 0.95 * Math.sin(k * Math.PI))
            ctx.beginPath()
            ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2)
            ctx.fill()
          }
          ctx.shadowBlur = 0
        }
        const pulse = (1 + 0.3 * Math.sin(t * 2.6 + i)) * (lit ? 1.5 : 1) * (1 + surge * 0.8)
        const halo = ctx.createRadialGradient(x, y, 0, x, y, 40 * pulse)
        halo.addColorStop(0, rgb(a.color, still ? 0.45 : 0.16))
        halo.addColorStop(1, rgb(a.color, 0))
        ctx.fillStyle = halo
        ctx.beginPath()
        ctx.arc(x, y, 40 * pulse, 0, Math.PI * 2)
        ctx.fill()
        for (let s = 0; s < 18; s++) {
          const a2 = s * 2.4 + t * (0.9 + (s % 3) * 0.35)
          const d = (8 + ((s * 7) % 22)) * (1 + 0.25 * Math.sin(t * 1.8 + s))
          ctx.fillStyle = rgb(a.color, 0.7)
          ctx.fillRect(x + Math.cos(a2) * d, y + Math.sin(a2) * d, 1.5, 1.5)
        }
        ctx.fillStyle = "#fff"
        ctx.shadowColor = rgb(a.color, 1)
        ctx.shadowBlur = 16
        ctx.beginPath()
        ctx.arc(x, y, 6 * (1 + 0.12 * Math.sin(t * 3 + i)), 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0

        const label = labels.current[i]
        if (label) {
          const left = x < cx
          label.style.transform = `translate(${left ? x - 26 : x + 26}px, ${y}px) translate(${left ? "-100%" : "0"}, -50%) scale(${lit ? 1.08 : 1})`
          label.style.transformOrigin = left ? "right center" : "left center"
        }
        const face = faces.current[i]
        if (face) face.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${(1 + 0.06 * Math.sin(t * 3 + i)) * (lit ? 1.2 : 1) * (1 + surge * 0.25)})`
      })
      if (brain.current) {
        const bounce = kick * Math.cos((t - brainKick) * 14) * 0.35
        brain.current.style.transform = `translate(-50%, -50%) scale(${1 + 0.06 * Math.sin(t * 1.4) + bounce + (hover === BRAIN ? 0.08 : 0)})`
      }

      if (still) return
      // Sparks from clicks, slowing as they fly.
      sparks = sparks.filter((p) => t - p.born < 1.2)
      for (const p of sparks) {
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.vx *= Math.pow(0.08, dt)
        p.vy *= Math.pow(0.08, dt)
        ctx.fillStyle = rgb(p.color, 1 - (t - p.born) / 1.2)
        ctx.fillRect(p.x - 1.2, p.y - 1.2, 2.4, 2.4)
      }
      // A soft light where the pointer is.
      if (mouse.inside) {
        const light = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, 90)
        light.addColorStop(0, "rgba(190,180,255,0.05)")
        light.addColorStop(1, "rgba(190,180,255,0)")
        ctx.fillStyle = light
        ctx.fillRect(mouse.x - 90, mouse.y - 90, 180, 180)
      }
    }

    // An agent at work (clicked, writing, or on something new): a ring out
    // from it, sparks, a rush of signals in, and the brain answers.
    function surge(i: number) {
      const agent = live.current.agents[i]
      if (!agent) return
      const t = now
      const spot = placeOf(i, live.current.agents.length, w, h, t)
      surges.set(i, t)
      ripples.push({ x: spot.x, y: spot.y, born: t, color: agent.color, strength: 2.4 })
      burst(spot.x, spot.y, [agent.color, [255, 255, 255]], 26, 160)
      later.push({
        at: t + 0.55,
        run: () => {
          brainKick = now
          ripples.push({ x: w / 2, y: h / 2, born: now, color: agent.color, strength: 1.8 })
        },
      })
    }
    function burst(x: number, y: number, colors: RGB[], count: number, force: number) {
      for (let n = 0; n < count; n++) {
        const angle = Math.random() * Math.PI * 2
        const v = force * (0.4 + Math.random())
        sparks.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, born: now, color: colors[n % colors.length] })
      }
    }
    const at = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }
    const onMove = (e: PointerEvent) => {
      const p = at(e)
      mouse.x = p.x
      mouse.y = p.y
      mouse.inside = true
      if (press) {
        const dx = p.x - press.lastX
        const dy = p.y - press.lastY
        if (Math.hypot(p.x - press.x, p.y - press.y) > 6) press.moved = true
        // Dragging stirs the cloud round, and tips it.
        spin = Math.max(-4, Math.min(4, spin + dx * 0.012))
        lean = Math.max(-0.8, Math.min(0.8, lean + dy * 0.004))
        press.lastX = p.x
        press.lastY = p.y
      }
    }
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const p = at(e)
      press = { x: p.x, y: p.y, lastX: p.x, lastY: p.y, moved: false }
      el.setPointerCapture(e.pointerId)
    }
    const onUp = (e: PointerEvent) => {
      const was = press
      press = null
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      if (!was || was.moved) return
      const { agents } = live.current
      const t = now
      const cx = w / 2
      const cy = h / 2
      const p = at(e)
      const i = spots.findIndex((s) => Math.hypot(s.x - p.x, s.y - p.y) < 26)
      if (i >= 0 && agents[i]) surge(i)
      else if (Math.hypot(cx - p.x, cy - p.y) < 34) {
        // The brain: it bounces, the cloud spins, and rings go out in every agent's colour.
        brainKick = t
        spin += 2.5
        const colors = agents.length ? agents.map((a) => a.color) : all
        colors.slice(0, 5).forEach((color, n) => {
          later.push({ at: t + n * 0.14, run: () => ripples.push({ x: cx, y: cy, born: now, color, strength: 2 }) })
        })
        burst(cx, cy, colors, 48, 260)
      } else {
        // Anywhere else: a drop where it lands.
        ripples.push({ x: p.x, y: p.y, born: t, color: [200, 190, 255], strength: 2.2 })
        burst(p.x, p.y, [[255, 255, 255], all[Math.floor(Math.random() * all.length)]], 18, 120)
      }
    }
    const onLeave = () => {
      mouse.inside = false
    }

    redraw.current = still ? () => draw(0) : null
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    if (still) return () => observer.disconnect()
    el.addEventListener("pointermove", onMove)
    el.addEventListener("pointerdown", onDown)
    el.addEventListener("pointerup", onUp)
    el.addEventListener("pointercancel", onUp)
    el.addEventListener("pointerleave", onLeave)
    let frame = requestAnimationFrame(function loop(ms) {
      draw(ms)
      frame = requestAnimationFrame(loop)
    })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      el.removeEventListener("pointermove", onMove)
      el.removeEventListener("pointerdown", onDown)
      el.removeEventListener("pointerup", onUp)
      el.removeEventListener("pointercancel", onUp)
      el.removeEventListener("pointerleave", onLeave)
      el.style.cursor = ""
    }
  }, [still, agents.length])

  return (
    <div ref={box} className="relative min-h-[260px] flex-1 touch-none overflow-hidden select-none">
      <canvas ref={canvas} aria-hidden className="absolute inset-0" />
      <div
        ref={brain}
        style={{ transform: "translate(-50%, -50%)" }}
        className="absolute top-1/2 left-1/2 flex size-14 items-center justify-center rounded-2xl bg-white shadow-[0_0_40px_rgba(170,150,255,0.65)]"
      >
        <BrandMark className="size-9" />
      </div>
      <ul aria-label="The crew">
        {agents.map((a, i) => (
          <li key={a.id}>
            <div
              ref={(node) => {
                faces.current[i] = node
              }}
              className="absolute top-0 left-0 rounded-full p-[2px]"
              style={{ background: rgb(a.color), boxShadow: `0 0 18px ${rgb(a.color, 0.9)}, 0 0 40px ${rgb(a.color, 0.4)}` }}
            >
              <AgentAvatar name={a.name} avatar={a.avatar} className="size-9 bg-[#07070d]" />
            </div>
            <div
              ref={(node) => {
                labels.current[i] = node
              }}
              className="absolute top-0 left-0 flex items-center gap-2 rounded-lg border bg-black/55 px-2.5 py-1 font-mono text-[12px] whitespace-nowrap backdrop-blur-sm"
              style={{ borderColor: rgb(a.color, 0.45), boxShadow: `0 0 14px ${rgb(a.color, 0.18)}` }}
            >
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: rgb(a.color) }} />
              <span className="font-semibold" style={{ color: rgb(a.color) }}>
                {a.name.toLowerCase()}
              </span>
              <span className="text-white/35">·</span>
              <span className="text-white/80">{a.status}</span>
            </div>
          </li>
        ))}
      </ul>
      {children}
    </div>
  )
}
