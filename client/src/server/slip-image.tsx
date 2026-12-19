import type { Receipt, ReceiptTrade } from "@/lib/api/types"

/**
 * An ended session's result as a paper till slip, the image its owner downloads:
 * narrow, monospaced, torn top and bottom. The session's details, its trades
 * as item lines, the money with a double-ruled net result, how it went, and
 * the crew. Every line has a fixed height, so the image is as tall as the
 * slip. Literal colours: the renderer has no CSS variables.
 */

const TEXT = "#191e27"
const TEXT_2 = "#3f4550"
const TEXT_3 = "#626873"
const RULE = "#c9d0dc"
const UP = "#1a7f4f"
const DOWN = "#c0362c"

const WIDTH = 760
const SLIP = 600
/** Around the slip: the canvas it lies on. */
const MARGIN = 72
const PAD = { top: 44, bottom: 40, side: 40 }
const TOOTH = 16

/** Line heights: every block of the slip is one of these tall. */
const H = {
  header: 132,
  rule: 30,
  double: 30,
  row: 32,
  sub: 24,
  title: 30,
  net: 52,
  footer: 26,
}

/** Items printed before "+N more". */
const ITEMS = 12

const ENDED: Record<NonNullable<Receipt["endReason"]>, string> = {
  time: "RAN ITS FULL TIME",
  drawdown: "STOPPED AT ITS LOSS LIMIT",
  stopped: "STOPPED EARLY",
}
const ROLES = { scout: "SCOUT", analyst: "ANALYST", risk: "RISK", trader: "TRADER" } as const

const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const usd = (n: number) => usdFormat.format(n)
/** "+$12.40", "-$3.10", "$0.00". */
const signedUsd = (n: number) => `${n > 0 ? "+" : ""}${usd(n)}`
/** "+12.40%" of what was put up. */
const percentOf = (part: number, whole: number) =>
  whole ? `${part >= 0 ? "+" : ""}${((part / whole) * 100).toFixed(2)}%` : "0.00%"
/** "GOLD" for "xyz:GOLD". */
const unit = (market: string) => market.replace(/^[^:]*:/, "")
const nameWords = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)
/** "3H 20M", "45M". */
function duration(from: string, to: string) {
  const minutes = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h}H${m ? ` ${m}M` : ""}` : `${m}M`
}
const upper = (s: string) => s.toUpperCase()
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "S"}`
const tradeWords = (t: ReceiptTrade) => `${t.side === "long" ? "LONG" : "SHORT"} ${unit(t.market)} ${t.leverage}X`
const tone = (n: number) => (n > 0 ? UP : n < 0 ? DOWN : TEXT_3)

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" })

type Block = { height: number; node: React.ReactNode }

function row(label: string, value: string, { color = TEXT, strong = false, sub }: { color?: string; strong?: boolean; sub?: string } = {}): Block {
  return {
    height: H.row + (sub ? H.sub : 0),
    node: (
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", height: H.row, alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <span style={{ fontSize: 19, color: strong ? TEXT : TEXT_2, fontWeight: strong ? 700 : 400 }}>{label}</span>
          <span style={{ fontSize: 19, color, fontWeight: strong ? 700 : 400 }}>{value}</span>
        </div>
        {sub && (
          <span style={{ display: "flex", height: H.sub, alignItems: "flex-start", fontSize: 14, color: TEXT_3 }}>{sub}</span>
        )}
      </div>
    ),
  }
}

const rule: Block = {
  height: H.rule,
  node: <div style={{ display: "flex", height: H.rule, alignItems: "center" }}><div style={{ display: "flex", width: "100%", borderTop: `2px dashed ${RULE}` }} /></div>,
}

const double: Block = {
  height: H.double,
  node: (
    <div style={{ display: "flex", height: H.double, alignItems: "center" }}>
      <div style={{ display: "flex", width: "100%", height: 8, borderTop: `2px solid ${TEXT}`, borderBottom: `2px solid ${TEXT}` }} />
    </div>
  ),
}

function title(text: string): Block {
  return {
    height: H.title,
    node: (
      <span style={{ display: "flex", height: H.title, alignItems: "center", fontSize: 14, letterSpacing: "0.18em", color: TEXT_3 }}>
        {text}
      </span>
    ),
  }
}

function centred(text: string, height: number, color = TEXT_3): Block {
  return {
    height,
    node: (
      <span style={{ display: "flex", height, alignItems: "center", justifyContent: "center", fontSize: 15, letterSpacing: "0.12em", color }}>
        {text}
      </span>
    ),
  }
}

/** A torn edge: teeth along the top (pointing up) or the bottom (pointing down). */
function Teeth({ top }: { top?: boolean }) {
  const count = Math.ceil(SLIP / TOOTH)
  const h = TOOTH / 2
  const points = top ? [`0,${h}`] : ["0,0"]
  for (let i = 0; i < count; i++)
    points.push(top ? `${i * TOOTH + h},0 ${(i + 1) * TOOTH},${h}` : `${i * TOOTH + h},${h} ${(i + 1) * TOOTH},0`)
  return (
    <svg width={SLIP} height={h} viewBox={`0 0 ${SLIP} ${h}`} style={{ display: "flex" }}>
      <polygon points={points.join(" ")} fill="#ffffff" />
    </svg>
  )
}

/** The slip for a receipt, and the image's size to fit it. */
export function slipImage(r: Receipt) {
  const paper = r.mode === "paper"
  const closed = r.wins + r.losses
  const more = r.items.length - ITEMS

  const header: Block = {
    height: H.header,
    node: (
      <div style={{ display: "flex", height: H.header, flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4 }}>
        <span style={{ fontSize: 30, fontWeight: 800, letterSpacing: "0.24em" }}>MAKBOTS</span>
        <span style={{ fontSize: 14, letterSpacing: "0.18em", color: TEXT_3 }}>AI TRADING TEAM · {upper(r.venue)} PERPS</span>
        <span
          style={{
            display: "flex",
            marginTop: 10,
            padding: "3px 12px",
            border: `2px solid ${TEXT}`,
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: "0.18em",
          }}
        >
          {paper ? "PAPER TRADING" : "LIVE TRADING"}
        </span>
      </div>
    ),
  }

  const blocks: Block[] = [
    header,
    rule,
    row("DATE", upper(dateFormat.format(new Date(r.endedAt)))),
    row("TIME", `${timeFormat.format(new Date(r.startedAt))} → ${timeFormat.format(new Date(r.endedAt))} UTC`),
    row("RAN FOR", (duration(r.startedAt, r.endedAt))),
    row("ENDED", r.endReason ? ENDED[r.endReason] : "ENDED"),
    rule,
    ...(r.items.length
      ? [
          title(`TRADES · ${r.items.length}`),
          ...r.items.slice(0, ITEMS).map((t) =>
            row(tradeWords(t), signedUsd(t.pnlUsd), {
              color: tone(t.pnlUsd),
              sub: `${usd(t.marginUsd)} MARGIN${t.by ? ` · ${upper(nameWords(t.by))}` : ""}`,
            }),
          ),
          ...(more > 0 ? [title(`+ ${more} MORE`)] : []),
        ]
      : [centred("NO TRADES TAKEN", H.row)]),
    rule,
    row("PUT UP", usd(r.budgetUsd)),
    row(`WON · ${plural(r.wins, "TRADE")}`, signedUsd(r.wonUsd), { color: r.wins ? tone(r.wonUsd) : TEXT_3 }),
    row(`LOST · ${plural(r.losses, "TRADE")}`, signedUsd(r.lostUsd), { color: r.losses ? tone(r.lostUsd) : TEXT_3 }),
    row("FEES (INCL.)", usd(r.feesUsd), { color: TEXT_3 }),
    double,
    {
      height: H.net,
      node: (
        <div style={{ display: "flex", height: H.net, alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 22, fontWeight: 800, letterSpacing: "0.12em" }}>NET RESULT</span>
          <span style={{ fontSize: 34, fontWeight: 800, color: tone(r.netUsd) }}>{signedUsd(r.netUsd)}</span>
        </div>
      ),
    },
    row("RETURN", percentOf(r.netUsd, r.budgetUsd), { color: tone(r.netUsd), strong: true }),
    double,
    row("ENDED WITH", usd(r.equityUsd), { strong: true }),
    rule,
    row("WIN RATE", closed ? `${Math.round((r.wins / closed) * 100)}% · ${r.wins}/${closed}` : "-"),
    ...(r.best ? [row(`BEST · ${tradeWords(r.best)}`, signedUsd(r.best.pnlUsd), { color: tone(r.best.pnlUsd) })] : []),
    ...(r.worst ? [row(`WORST · ${tradeWords(r.worst)}`, signedUsd(r.worst.pnlUsd), { color: tone(r.worst.pnlUsd) })] : []),
    row("TRADED", usd(r.volumeUsd)),
    ...(r.reviews.approved + r.reviews.rejected > 0
      ? [row("RISK REVIEWS", `${r.reviews.approved} OK · ${r.reviews.rejected} NO`)]
      : []),
    ...(r.watchesHit > 0 ? [row("WATCHES HIT", String(r.watchesHit))] : []),
    row("TEAM WOKEN", plural(r.rounds, "TIME")),
    ...(r.byMarket.length
      ? [
          rule,
          title("BY MARKET"),
          ...r.byMarket.map((m) => row(`${unit(m.market)} · ${m.trades}`, signedUsd(m.netUsd), { color: tone(m.netUsd) })),
        ]
      : []),
    rule,
    title(`CREW · ${r.crew.length} AI AGENTS`),
    ...r.crew.map((m) => row(upper(nameWords(m.name)), ROLES[m.role], { color: TEXT_3 })),
    rule,
    centred("*** TRADED ON ITS OWN · ZERO CLICKS ***", H.footer),
    centred(paper ? "REAL PRICES · NO REAL MONEY" : "LIMITS HELD BY CODE", H.footer),
  ]

  const slipHeight = PAD.top + PAD.bottom + blocks.reduce((sum, b) => sum + b.height, 0)
  const size = { width: WIDTH, height: MARGIN * 2 + TOOTH + slipHeight }

  const element = (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
        paddingTop: MARGIN,
        backgroundColor: "#e8eef8",
        fontFamily: "Mono",
        color: TEXT,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", width: SLIP }}>
        <Teeth top />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            height: slipHeight,
            padding: `${PAD.top}px ${PAD.side}px ${PAD.bottom}px`,
            backgroundColor: "#ffffff",
            boxShadow: "0 24px 40px -20px #1e3c8c55",
          }}
        >
          {blocks.map((b, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", height: b.height, flexShrink: 0 }}>
              {b.node}
            </div>
          ))}
        </div>
        <Teeth />
      </div>
    </div>
  )

  return { element, size }
}
