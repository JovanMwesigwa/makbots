"use client"

import * as React from "react"
import { ArrowUp, Check, ChevronDown, ChevronRight, Columns2, Ellipsis, LayoutGrid, Plus, Search, Settings, ShieldCheck, Sparkles } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { BookCard, QuotesCard, type BookAnswer, type Quotes } from "@/components/agents/market-cards"
import { OddsCard, type OddsAnswer } from "@/components/agents/prediction-cards"
import { AppMark } from "@/components/apps/apps-catalog"
import { cn } from "@/lib/utils"

/**
 * A small, clickable copy of the app for the front page: the sidebar, a chat
 * and the composer, in the app's own look. Everything in it is an example,
 * scripted here: switching agents, opening "Used 1 tool", the suggested
 * prompts (the app's own price and order-book cards) and approving a trade
 * work; anything else typed gets a note that it's a preview.
 */

/** A step the agent took: in an app (its icon), or asking a teammate (their face). */
interface Tool {
  app?: string
  agent?: string
  label: string
}
/** A position waiting for the user's approval, as the app's order ticket shows it. */
interface Trade {
  market: string
  side: "long" | "short"
  leverage: number
  rows: [label: string, value: string][]
  rules: string[]
  sent: string
}
type Message =
  | { from: "you"; text: string }
  | { from: string; text: string; tools?: Tool[]; trade?: Trade; quotes?: Quotes; book?: BookAnswer; odds?: OddsAnswer }
interface Suggestion {
  prompt: string
  reply: Extract<Message, { tools?: Tool[] }>
}
interface Chat {
  id: string
  name: string
  role: string
  time: string
  members?: string[]
  history: Message[]
  suggestions: Suggestion[]
}

/** BTC's book for the order-book prompt: levels a dollar apart around $96,140. */
const BOOK: BookAnswer = {
  venue: "hyperliquid",
  venueName: "Hyperliquid",
  market: "BTC",
  bids: [2.41, 1.12, 3.05, 0.86, 1.94, 4.2, 0.73, 2.66, 1.38, 5.1].map((size, i) => ({
    price: 96139 - i,
    size,
    orders: 3 + ((i * 7) % 11),
  })),
  asks: [1.87, 0.94, 2.21, 3.4, 0.61, 1.75, 2.9, 0.88, 3.62, 1.2].map((size, i) => ({
    price: 96140 + i,
    size,
    orders: 2 + ((i * 5) % 9),
  })),
}

/** Gold, Tesla and Anthropic: markets on Hyperliquid's xyz exchange. */
const QUOTES: Quotes = {
  venue: "hyperliquid",
  venueName: "Hyperliquid",
  quotes: [
    { market: "xyz:GOLD", price: 2648.3, change24hPercent: 0.84, fundingHourlyPercent: 0.0011, volume24hUsd: 41_200_000, maxLeverage: 20 },
    { market: "xyz:TSLA", price: 431.62, change24hPercent: -1.92, fundingHourlyPercent: -0.0004, volume24hUsd: 18_700_000, maxLeverage: 10 },
    { market: "xyz:ANT", price: 312.4, change24hPercent: 3.37, fundingHourlyPercent: 0.0025, volume24hUsd: 6_300_000, maxLeverage: 5 },
  ],
}

/** A binary market for the preview's odds card: Yes at `yes`, No the rest. */
const yesNo = (id: string, question: string, yes: number, volumeUsd: number, endDate: string) => ({
  id,
  question,
  slug: null,
  label: null,
  outcomes: [
    { name: "Yes", price: yes, tokenId: `${id}-yes` },
    { name: "No", price: Math.round((1 - yes) * 100) / 100, tokenId: `${id}-no` },
  ],
  volumeUsd,
  volume24hUsd: volumeUsd / 6,
  liquidityUsd: volumeUsd / 20,
  dayChange: null,
  endDate,
  closed: false,
  winner: null,
  kind: null,
})

/** Markets worth a look, as the app's prediction_opportunities card shows them (an example). */
const ODDS: OddsAnswer = {
  venue: "polymarket",
  venueName: "Polymarket",
  query: null,
  opportunities: true,
  events: [
    {
      id: "lp-1",
      slug: null,
      title: "Will Liverpool beat Arsenal on Sunday?",
      url: "https://polymarket.com",
      endDate: "2026-12-20T18:30:00Z",
      volumeUsd: 2_400_000,
      volume24hUsd: 410_000,
      markets: [yesNo("lp-1m", "Will Liverpool beat Arsenal on Sunday?", 0.45, 2_400_000, "2026-12-20T18:30:00Z")],
      why: ["Liverpool's odds rose 8 points this week", "$410K traded today, so it's easy to get in and out"],
    },
    {
      id: "lp-2",
      slug: null,
      title: "Will Bitcoin close above $100,000 on Friday?",
      url: "https://polymarket.com",
      endDate: "2026-12-19T23:59:00Z",
      volumeUsd: 5_100_000,
      volume24hUsd: 880_000,
      markets: [yesNo("lp-2m", "Will Bitcoin close above $100,000 on Friday?", 0.31, 5_100_000, "2026-12-19T23:59:00Z")],
      why: ["BTC is 4% below the line with three days to go", "Decided in 3 days"],
    },
  ],
}

const CHATS: Chat[] = [
  {
    id: "mak",
    name: "Mak",
    role: "Trader",
    time: "08:00",
    history: [
      {
        from: "mak",
        text: "Morning. **$12,480** across Base and Hyperliquid. **1 position:** ETH long 3x, up $214 (+6.1%), liquidation 28% away. Funding is paying you 0.0012% an hour.",
      },
      { from: "you", text: "/long BTC 500 5x sl 95000 tp 110000" },
      {
        from: "mak",
        tools: [
          { app: "hyperliquid", label: "Read BTC's price and order book" },
          { app: "hyperliquid", label: "Checked it against your trading rules" },
        ],
        text: "Here's the ticket, inside your rules. Change anything you like, then open it:",
        trade: {
          market: "BTC",
          side: "long",
          leverage: 5,
          rows: [
            ["Size", "$500 · 0.0052 BTC"],
            ["Margin", "$100"],
            ["Entry", "~$96,140"],
            ["Liquidation", "~$77,400"],
            ["Stop-loss", "$95,000"],
            ["Take-profit", "$110,000"],
          ],
          rules: ["Most leverage: 10x", "Largest trade: $1,000", "Markets: BTC, ETH, SOL and gold"],
          sent: "Opened: long 0.0052 BTC at $96,152, 5x. Your stop-loss at $95,000 and take-profit at $110,000 are set.",
        },
      },
    ],
    suggestions: [
      {
        prompt: "What does the BTC order book look like?",
        reply: {
          from: "mak",
          tools: [{ app: "hyperliquid", label: "Read BTC's order book" }],
          text: "Tight: a $1 spread, and bids slightly outweigh asks near the price.",
          book: BOOK,
        },
      },
      {
        prompt: "Any good bets this week?",
        reply: {
          from: "mak",
          tools: [{ app: "polymarket", label: "Found 2 markets worth a look" }],
          text: "Two stand out on Polymarket. A **$10** bet on Liverpool at 45% would pay **$22.22** if they win. Want me to place it, on paper or live?",
          odds: ODDS,
        },
      },
      {
        prompt: "Price of gold, Tesla and Anthropic",
        reply: {
          from: "mak",
          tools: [{ app: "hyperliquid", label: "Looked up 3 markets" }],
          text: "All three trade on Hyperliquid's xyz exchange:",
          quotes: QUOTES,
        },
      },
    ],
  },
  {
    id: "koko",
    name: "Koko",
    role: "Customer support",
    time: "21:58",
    history: [
      { from: "you", text: "A user says their USDC bridge to Solana hasn't arrived after 20 minutes." },
      {
        from: "koko",
        tools: [{ app: "relay", label: "Looked up the bridge transfer" }],
        text: "Found it: the transfer left Base and is waiting for Solana to confirm, which is taking up to 30 minutes right now. I've replied with the link and will check again in 15 minutes.",
      },
    ],
    suggestions: [
      {
        prompt: "Answer today's questions about fees",
        reply: {
          from: "koko",
          tools: [{ app: "gmail", label: "Sent 3 replies" }],
          text: "Answered 3 fee questions with the help center's fee table. One user asked for a refund of a failed swap's gas: that's yours to decide, so I've left it for you.",
        },
      },
    ],
  },
  {
    id: "boki",
    name: "Boki",
    role: "Partnerships and BD",
    time: "22:00",
    history: [
      {
        from: "boki",
        text: "This week's pipeline: **2 new** (a wallet integration and an exchange listing), **3 moving**, **1 stuck**: the Solana grant has been quiet for 9 days.",
      },
    ],
    suggestions: [
      {
        prompt: "Draft a follow-up to the grant team",
        reply: {
          from: "boki",
          text: "Here's a draft:\n\n“Hi team, following up on our grant application from the 2nd. Happy to share the v2.3 metrics or walk you through the integration this week.”\n\nWant me to send it from your Gmail?",
        },
      },
    ],
  },
  {
    id: "tiko",
    name: "Tiko",
    role: "Engineering ops",
    time: "",
    history: [],
    suggestions: [
      {
        prompt: "Triage today's GitHub issues",
        reply: {
          from: "tiko",
          tools: [
            { app: "github", label: "Read 6 new issues" },
            { app: "linear", label: "Created 4 Linear issues" },
          ],
          text: "Triaged 6 new issues into Linear. **2 high priority:** wallet connect fails on Safari, and swap quotes time out on Polygon. 2 more were duplicates; I noted them on the originals.",
        },
      },
    ],
  },
  {
    id: "team",
    name: "Team Trading",
    role: "Mak, Koko, Boki +1 more",
    time: "",
    members: ["mak", "koko", "boki", "tiko"],
    history: [
      { from: "you", text: "@Mak how did this week's trades do?" },
      {
        from: "mak",
        text: "Up $642 across 4 trades: 3 closed at their take-profit, 1 at its stop-loss. The ETH long is still open, up 6.1%.",
      },
    ],
    suggestions: [],
  },
]

const NAMES: Record<string, string> = { mak: "Mak", koko: "Koko", boki: "Boki", tiko: "Tiko" }

/** **bold** and line breaks, like the app's replies. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <p key={i} className={cn(!line && "h-2")}>
          {line.split(/(\*\*[^*]+\*\*)/).map((part, j) =>
            part.startsWith("**") ? (
              <strong key={j} className="font-[630] text-g-1">
                {part.slice(2, -2)}
              </strong>
            ) : (
              part
            ),
          )}
        </p>
      ))}
    </>
  )
}

function ToolRow({ tools }: { tools: Tool[] }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="group flex h-7 w-fit items-center gap-2 rounded-md t-label outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span className="flex -space-x-1">
          {tools.map((tool, i) => (
            <span key={i} className="flex size-5 items-center justify-center rounded-md bg-(--g-raised) shadow-(--g-sh-raised)">
              {tool.agent ? (
                <AgentAvatar name={tool.agent} className="size-4" />
              ) : (
                <AppMark appKey={tool.app ?? ""} className="size-3.5" />
              )}
            </span>
          ))}
        </span>
        <span className="text-g-2 transition-colors group-hover:text-g-1">
          Used {tools.length} {tools.length === 1 ? "tool" : "tools"}
        </span>
        <ChevronRight className={cn("size-3.5 text-g-4 transition-transform duration-200", open && "rotate-90")} />
      </button>
      {open && (
        <ol className="mt-1 ml-[9.5px] flex flex-col gap-1.5 border-l border-border py-1 pl-[18px]">
          {tools.map((tool, i) => (
            <li key={i} className="flex items-center gap-2 t-meta text-g-3">
              <Check className="size-3.5 text-(--g-st-done)" />
              {tool.label}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/**
 * A position to approve, like the app's order ticket: the market and the
 * proposed side in the header, the order's figures, the rules it was checked
 * against, then Long (or Short) to open it.
 */
function TradeCard({ trade, onApprove }: { trade: Trade; onApprove?: () => void }) {
  const [state, setState] = React.useState<"asking" | "opened" | "declined">("asking")
  const [rulesOpen, setRulesOpen] = React.useState(false)
  const long = trade.side === "long"
  return (
    <div className="flex w-full max-w-md flex-col">
      <div className="rounded-(--g-r-xl) bg-foreground/[0.04] p-1 ring-1 ring-border/50">
        <div className="flex h-8 items-center justify-between gap-3 px-3 text-[12px] text-g-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <AppMark appKey="hyperliquid" className="size-3.5 shrink-0" />
            <span className="truncate">{trade.market} · Hyperliquid perp</span>
          </span>
          <span className={cn("t-meta tabular-nums", long ? "text-(--g-st-done-text)" : "text-(--g-danger)")}>
            Proposed {trade.side} {trade.leverage}x
          </span>
        </div>
        <div className="rounded-[calc(var(--g-r-xl)-4px)] bg-background p-3 shadow-xs ring-1 ring-border/70">
          <div className="grid grid-cols-2 gap-1 rounded-(--g-r-ctl) bg-foreground/[0.05] p-0.5 t-label">
            <span className={cn("rounded-[6px] py-1 text-center", long ? "bg-background text-(--g-st-done-text) shadow-xs" : "text-g-3")}>
              Buy / Long
            </span>
            <span className={cn("rounded-[6px] py-1 text-center", !long ? "bg-background text-(--g-danger) shadow-xs" : "text-g-3")}>
              Sell / Short
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
            {trade.rows.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-2">
                <dt className="t-meta text-g-3">{label}</dt>
                <dd className="t-label text-g-1 tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {state === "asking" ? (
            <button
              type="button"
              onClick={() => {
                setState("opened")
                onApprove?.()
              }}
              className={cn(
                "mt-3 h-9 w-full rounded-(--g-r-ctl) t-label text-white transition-[filter,transform] hover:brightness-105 active:scale-[.98]",
                long ? "bg-[#1f8959]" : "bg-[#d33a3c]",
              )}
            >
              {long ? "Buy / Long" : "Sell / Short"} {trade.market}
            </button>
          ) : (
            <p className={cn("mt-3 flex h-9 items-center justify-center gap-1.5 t-label", state === "opened" ? "text-(--g-st-done-text)" : "text-g-3")}>
              {state === "opened" && <Check className="size-4" />}
              {state === "opened" ? "Opened" : "Not opened"}
            </p>
          )}
          <div className="mt-3 border-t border-border/60 pt-2.5">
            <button
              type="button"
              aria-expanded={rulesOpen}
              onClick={() => setRulesOpen((o) => !o)}
              className="flex w-full items-center gap-1.5 t-meta text-g-3 outline-hidden hover:text-g-1"
            >
              <ShieldCheck className="size-3.5 text-primary" />
              Checked against your rules
              <ChevronDown className={cn("ml-auto size-3.5 transition-transform", rulesOpen && "rotate-180")} />
            </button>
            {rulesOpen && (
              <ul className="mt-2 flex flex-col gap-0.5 pl-5 t-meta text-g-3">
                {trade.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="flex min-h-10 items-center px-2">
          {state === "asking" && (
            <button
              type="button"
              onClick={() => setState("declined")}
              className="rounded-full px-2 py-1 text-[12px] text-g-3 transition-colors hover:bg-foreground/[0.05] hover:text-g-1"
            >
              Not now
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function AgentMessage({ message, onPaid }: { message: Extract<Message, { tools?: Tool[] }>; onPaid?: (text: string) => void }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <AgentAvatar name={message.from} className="size-7" />
        <span className="t-label text-g-1">{NAMES[message.from] ?? message.from}</span>
      </div>
      {message.tools && <ToolRow tools={message.tools} />}
      <div className="flex flex-col gap-1 t-read text-g-1">
        <Rich text={message.text} />
      </div>
      {message.trade && <TradeCard trade={message.trade} onApprove={() => onPaid?.(message.trade!.sent)} />}
      {message.quotes && <QuotesCard quotes={message.quotes} />}
      {message.book && <BookCard book={message.book} />}
      {message.odds && <OddsCard odds={message.odds} />}
    </div>
  )
}

/** The sidebar's second line for a chat: its last reply, or what it's doing. */
function statusOf(chat: Chat, messages: Message[], working: boolean) {
  if (working) return { label: "Working", detail: "", tone: "text-(--g-st-working-text)" }
  if (chat.members) return { label: "", detail: chat.role, tone: "" }
  const last = [...messages].reverse().find((m) => m.from !== "you")
  if (!last) return { label: "Ready", detail: "", tone: "text-g-2" }
  // Waiting on an approval: the user's turn.
  if ("trade" in last && last.trade) return { label: "Needs you", detail: "Approve a trade", tone: "text-(--g-st-needs)" }
  return { label: "Done", detail: last.text.replace(/\*\*/g, ""), tone: "text-(--g-st-done-text)" }
}

export function AppPreview() {
  const [active, setActive] = React.useState("mak")
  const [threads, setThreads] = React.useState<Record<string, Message[]>>(() =>
    Object.fromEntries(CHATS.map((c) => [c.id, c.history])),
  )
  const [used, setUsed] = React.useState<Record<string, string[]>>({})
  const [working, setWorking] = React.useState<string>()
  const [draft, setDraft] = React.useState("")
  const [query, setQuery] = React.useState("")
  const scroller = React.useRef<HTMLDivElement>(null)
  const chat = CHATS.find((c) => c.id === active)!
  const messages = threads[active]
  const suggestions = chat.suggestions.filter((s) => !used[active]?.includes(s.prompt))

  // New messages scroll the chat (never the page) to the bottom.
  React.useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" })
  }, [messages, working])

  const add = (id: string, message: Message) => setThreads((t) => ({ ...t, [id]: [...t[id], message] }))

  const send = (text: string) => {
    if (!text.trim() || working) return
    const id = active
    const suggestion = chat.suggestions.find((s) => s.prompt === text)
    add(id, { from: "you", text })
    setDraft("")
    setWorking(id)
    if (suggestion) setUsed((u) => ({ ...u, [id]: [...(u[id] ?? []), suggestion.prompt] }))
    const reply: Message = suggestion?.reply ?? {
      from: chat.members ? "mak" : id,
      text: "This is a preview, so I can't do that here. Download Makbots and I'll get on it for real.",
    }
    window.setTimeout(() => {
      add(id, reply)
      setWorking(undefined)
    }, suggestion?.reply.tools ? 1400 : 800)
  }

  const visible = CHATS.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))

  return (
    <div
      className="w-full max-w-[1120px] overflow-hidden rounded-[14px] shadow-(--g-sh-dialog) ring-1 ring-black/10"
      style={{ background: "var(--g-sky), var(--g-frame)" }}
    >
      {/* Title bar */}
      <div className="flex h-9 items-center gap-2 px-4" aria-hidden="true">
        <span className="size-3 rounded-full bg-[#ff5f57]" />
        <span className="size-3 rounded-full bg-[#febc2e]" />
        <span className="size-3 rounded-full bg-[#28c840]" />
      </div>

      <div className="flex h-[600px] gap-2 px-2 pb-2">
        {/* Sidebar */}
        <aside className="hidden w-[252px] shrink-0 flex-col rounded-(--g-r-xl) bg-(--g-glass-side) md:flex">
          <div className="flex flex-col gap-2 p-3 pb-1">
            <label className="flex h-9 items-center gap-2 rounded-(--g-r-ctl) bg-(--g-sunk) px-2.5 shadow-(--g-sh-field)">
              <Search className="size-4 text-g-3" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search agents"
                aria-label="Search agents"
                className="min-w-0 flex-1 bg-transparent t-body text-g-1 outline-none placeholder:text-g-3"
              />
            </label>
            <span className="my-1.5 flex h-10 items-center justify-center gap-2 rounded-(--g-r-ctl) bg-(--g-primary) t-label text-(--g-on-accent)">
              <Plus className="size-4" /> Hire an agent
            </span>
          </div>
          <ul className="flex flex-1 flex-col gap-1 overflow-y-auto px-2">
            {visible.map((c) => {
              const status = statusOf(c, threads[c.id], working === c.id)
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setActive(c.id)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-(--g-r-ctl) px-2.5 py-2.5 text-left transition-colors",
                      active === c.id ? "bg-(--g-side-sel) shadow-(--g-sh-side-sel)" : "hover:bg-(--g-hover)",
                    )}
                  >
                    {c.members ? (
                      <span className="relative size-10 shrink-0">
                        <AgentAvatar name={c.members[0]} className="absolute top-0 left-0 size-6" />
                        <AgentAvatar name={c.members[1]} className="absolute top-0 right-0 size-6" />
                        <AgentAvatar name={c.members[2]} className="absolute bottom-0 left-2 size-6" />
                      </span>
                    ) : (
                      <AgentAvatar name={c.id} className="size-10 shrink-0" />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 items-baseline gap-1.5">
                        <span className="shrink-0 t-name text-g-1">{c.name}</span>
                        {!c.members && <span className="min-w-0 truncate t-meta text-g-3">{c.role}</span>}
                        {c.time && <span className="ml-auto shrink-0 pl-1 t-meta text-g-3 tabular-nums">{c.time}</span>}
                      </span>
                      <span className="flex min-w-0 items-center gap-1 t-meta text-g-3">
                        {status.label && <span className={cn("shrink-0 font-medium", status.tone)}>{status.label}</span>}
                        {status.label && status.detail && <span>·</span>}
                        {status.detail && <span className="min-w-0 truncate">{status.detail}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="flex items-center gap-1.5 px-3 pb-3">
            <span className="flex size-6 items-center justify-center rounded-[30%] bg-primary t-caption text-primary-foreground">D</span>
            <span className="t-label text-g-1">Default</span>
            <span className="ml-auto flex items-center gap-1 text-g-3">
              <LayoutGrid className="size-4" />
              <Settings className="ml-2 size-4" />
            </span>
          </div>
        </aside>

        {/* Chat */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-(--g-r-xl) bg-(--g-canvas) shadow-(--g-sh-shell)">
          <header className="flex items-center gap-3 border-b border-(--g-line) px-5 py-3">
            {/* Narrow screens: the agents in a row, in place of the sidebar. */}
            <div className="flex gap-1 md:hidden">
              {CHATS.filter((c) => !c.members).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-label={c.name}
                  onClick={() => setActive(c.id)}
                  className={cn("rounded-full p-0.5", active === c.id && "bg-(--g-accent-soft)")}
                >
                  <AgentAvatar name={c.id} className="size-8" />
                </button>
              ))}
            </div>
            <span className="hidden items-center gap-3 md:flex">
              {chat.members ? (
                <span className="relative size-10">
                  <AgentAvatar name="mak" className="absolute top-0 left-0 size-6" />
                  <AgentAvatar name="koko" className="absolute top-0 right-0 size-6" />
                  <AgentAvatar name="boki" className="absolute bottom-0 left-2 size-6" />
                </span>
              ) : (
                <AgentAvatar name={chat.id} className="size-10" />
              )}
              <span className="flex flex-col">
                <span className="t-title text-g-1">{chat.name}</span>
                <span className="t-meta text-g-3">{chat.role}</span>
              </span>
            </span>
            <span className="ml-auto flex items-center gap-3 text-g-3" aria-hidden="true">
              <Columns2 className="size-4" />
              <Ellipsis className="size-4" />
            </span>
          </header>

          <div ref={scroller} className="flex-1 overflow-y-auto px-5 py-6">
            <div className="mx-auto flex max-w-[640px] flex-col gap-6">
              {messages.length === 0 && !working && (
                <div className="flex flex-col items-center gap-3 py-10 text-center">
                  <AgentAvatar name={chat.id} className="size-16" />
                  <p className="t-title text-g-1">{chat.name} is ready</p>
                  <p className="t-body text-g-3">Try one of the prompts below.</p>
                </div>
              )}
              {messages.map((m, i) =>
                m.from === "you" ? (
                  <p
                    key={i}
                    className="ml-auto max-w-[80%] rounded-[18px_18px_6px_18px] bg-(--g-bubble-me) px-4 py-2 t-read text-g-1 shadow-(--g-bubble-me-sh)"
                  >
                    {m.text}
                  </p>
                ) : (
                  <AgentMessage key={i} message={m} onPaid={(text) => add(active, { from: m.from, text })} />
                ),
              )}
              {working === active && (
                <div className="flex items-center gap-2.5">
                  <AgentAvatar name={chat.members ? "mak" : chat.id} working className="size-7" />
                  <span className="t-label text-g-3">Working…</span>
                </div>
              )}
            </div>
          </div>

          <div className="px-4 pb-4">
            <div className="mx-auto flex max-w-[640px] flex-col gap-2">
              {suggestions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s.prompt}
                      type="button"
                      disabled={Boolean(working)}
                      onClick={() => send(s.prompt)}
                      className="rounded-full bg-(--g-tag) px-3 py-1.5 t-label text-g-2 transition-colors hover:bg-(--g-tag-hover) hover:text-g-1 disabled:opacity-50"
                    >
                      {s.prompt}
                    </button>
                  ))}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  send(draft)
                }}
                className="flex flex-col gap-2 rounded-(--g-r-composer) bg-(--g-glass-card) p-3 shadow-(--g-sh-composer) backdrop-blur-[28px]"
              >
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={chat.members ? "Type @ to name an agent" : `Message ${chat.name}`}
                  aria-label={`Message ${chat.name}`}
                  className="h-8 bg-transparent px-1.5 t-read text-g-1 outline-none placeholder:text-g-3"
                />
                <div className="flex items-center gap-1">
                  {!chat.members && (
                    <>
                      <span className="flex h-7 items-center gap-1.5 rounded-(--g-r-ctl) px-1.5 t-label text-g-2">
                        <Sparkles className="size-3.5 text-primary" /> Gemini 3 Flash Preview
                        <ChevronDown className="size-3.5 text-g-4" />
                      </span>
                      <span className="flex h-7 items-center gap-1.5 rounded-(--g-r-ctl) px-1.5 t-label text-g-2">
                        <ShieldCheck className="size-3.5" /> Ask
                        <ChevronDown className="size-3.5 text-g-4" />
                      </span>
                    </>
                  )}
                  <button
                    type="submit"
                    aria-label="Send"
                    disabled={!draft.trim() || Boolean(working)}
                    className="ml-auto flex size-8 items-center justify-center rounded-full bg-(--g-primary) text-(--g-on-accent) transition-opacity disabled:opacity-35"
                  >
                    <ArrowUp className="size-4" />
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
