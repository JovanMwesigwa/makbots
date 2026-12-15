"use client"

import * as React from "react"
import { ArrowUp, Check, ChevronDown, ChevronRight, Columns2, Ellipsis, LayoutGrid, Plus, Search, Settings, ShieldCheck, Sparkles } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { AppIcon } from "@/components/apps/apps-catalog"
import { ChainLogo, TokenLogo } from "@/components/apps/crypto-logos"
import { cn } from "@/lib/utils"

/**
 * A small, clickable copy of the app for the front page: the sidebar, a chat
 * and the composer, in the app's own look. Everything in it is an example,
 * scripted here: switching agents, opening "Used 1 tool", the suggested
 * prompts and approving a payment work; anything else typed gets a note
 * that it's a preview.
 */

/** A step the agent took: in an app (its icon), or asking a teammate (their face). */
interface Tool {
  app?: string
  agent?: string
  label: string
}
interface Payment {
  amount: string
  to: string
  chain: string
  limit: string
  sent: string
}
/** A swap waiting for the user's approval, as the app asks for one. */
interface Swap {
  app: string
  appName: string
  chain: string
  chainName: string
  pay: { amount: string; symbol: string }
  get: { amount: string; symbol: string }
  rate: string
  fee: string
  sent: string
}
type Message =
  | { from: "you"; text: string }
  | { from: string; text: string; tools?: Tool[]; payment?: Payment; swap?: Swap }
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

const CHATS: Chat[] = [
  {
    id: "mak",
    name: "Mak",
    role: "Chief of staff",
    time: "22:00",
    history: [
      {
        from: "mak",
        text: "Thanks for connecting Google Calendar. You have one event this week: an **intro call with Ama** on Monday, 14:00 to 14:30 on Google Meet. The rest of your week is clear.",
      },
      { from: "you", text: "Swap 500 USDC to WETH on Base" },
      {
        from: "mak",
        tools: [
          { app: "wallet", label: "Checked your wallet's USDC on Base" },
          { app: "uniswap", label: "Found the best price on Uniswap" },
        ],
        text: "Uniswap has the best price right now. Approve it and I'll swap:",
        swap: {
          app: "uniswap",
          appName: "Uniswap",
          chain: "base",
          chainName: "Base",
          pay: { amount: "500", symbol: "USDC" },
          get: { amount: "0.1987", symbol: "WETH" },
          rate: "1 WETH = 2,516.4 USDC",
          fee: "Under $0.01",
          sent: "Swapped. 0.1991 WETH is in your wallet on Base, a little more than the least you approved.",
        },
      },
    ],
    suggestions: [
      {
        prompt: "Pay the designer's invoice: 1,200 USDC on Base",
        reply: {
          from: "mak",
          tools: [{ app: "wallet", label: "Checked your wallet's USDC on Base" }],
          text: "You have 8,450 USDC on Base. Here's the payment for you to approve:",
          payment: {
            amount: "1,200 USDC",
            to: "0x8f3a…41c2",
            chain: "base",
            limit: "Within Mak's limit of 2,000 USDC a payment",
            sent: "Sent. 1,200 USDC is on its way to 0x8f3a…41c2 on Base.",
          },
        },
      },
      {
        prompt: "Write my Monday brief",
        reply: {
          from: "mak",
          tools: [
            { agent: "tiko", label: "Asked Tiko for the release status" },
            { agent: "boki", label: "Asked Boki for the pipeline" },
          ],
          text: "**Money:** 48,200 USDC across Base and Solana, 6,000 earning on Aave.\n**Launch:** v2.3 is in review with 2 blockers; Tiko expects Thursday.\n**Pipeline:** 3 deals moving, 1 quiet for 9 days (Boki is chasing it).\n**Waiting on you:** the grant application draft, since Friday.",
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
    name: "Team talk",
    role: "Mak, Koko, Boki +1 more",
    time: "",
    members: ["mak", "koko", "boki", "tiko"],
    history: [
      { from: "you", text: "@Mak what's the plan for launch week?" },
      {
        from: "mak",
        text: "Tiko ships v2.3 on Thursday, Koko has the help center updated by Wednesday, and Boki has 2 partner announcements ready for Friday.",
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
                <AppIcon appKey={tool.app ?? ""} className="size-3.5" />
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

/** Approve or Decline, then what was decided. */
function Decision({ onApprove }: { onApprove?: () => void }) {
  const [state, setState] = React.useState<"asking" | "sent" | "declined">("asking")
  return state === "asking" ? (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={() => {
          setState("sent")
          onApprove?.()
        }}
        className="h-8 flex-1 rounded-(--g-r-ctl) bg-(--g-primary) t-label text-(--g-on-accent) transition-[background,transform] hover:bg-(--g-primary-hover) active:scale-[.97]"
      >
        Approve
      </button>
      <button
        type="button"
        onClick={() => setState("declined")}
        className="h-8 flex-1 rounded-(--g-r-ctl) bg-(--g-raised) t-label text-g-1 shadow-(--g-sh-raised) active:scale-[.97]"
      >
        Decline
      </button>
    </div>
  ) : (
    <p className={cn("flex items-center gap-1.5 t-label", state === "sent" ? "text-(--g-st-done-text)" : "text-g-3")}>
      {state === "sent" ? <Check className="size-4" /> : null}
      {state === "sent" ? "Approved" : "Declined"}
    </p>
  )
}

/** A swap to approve: what's paid and the least that comes back, on which exchange and network. */
function SwapCard({ swap, onApprove }: { swap: Swap; onApprove?: () => void }) {
  return (
    <div className="flex max-w-[380px] flex-col gap-3 rounded-(--g-r-xl) bg-(--g-raised) p-3.5 shadow-(--g-sh-card)">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 t-label text-g-1">
          <AppIcon appKey={swap.app} className="size-4" /> Swap on {swap.appName}
        </span>
        <span className="flex items-center gap-1.5 t-meta text-g-3">
          <ChainLogo family={swap.chain} className="size-4" /> {swap.chainName}
        </span>
      </div>
      <div className="flex flex-col gap-1 rounded-(--g-r-lg) bg-(--g-well) p-2.5">
        {[
          { label: "You pay", ...swap.pay },
          { label: "You get at least", ...swap.get },
        ].map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3">
            <span className="t-meta text-g-3">{row.label}</span>
            <span className="flex items-center gap-1.5 t-label text-g-1 tabular-nums">
              <TokenLogo symbol={row.symbol} className="size-4" />
              {row.amount} {row.symbol}
            </span>
          </div>
        ))}
      </div>
      <div className="flex justify-between t-meta text-g-3">
        <span>{swap.rate}</span>
        <span>Network fee {swap.fee}</span>
      </div>
      <Decision onApprove={onApprove} />
    </div>
  )
}

function PaymentCard({ payment, onApprove }: { payment: Payment; onApprove?: () => void }) {
  return (
    <div className="flex max-w-[380px] flex-col gap-3 rounded-(--g-r-xl) bg-(--g-raised) p-3.5 shadow-(--g-sh-card)">
      <div className="flex items-center justify-between gap-3">
        <span className="t-label text-g-1">Send {payment.amount}</span>
        <span className="flex items-center gap-1.5 t-meta text-g-3">
          <ChainLogo family={payment.chain} className="size-4" /> Base
        </span>
      </div>
      <div className="flex justify-between t-meta text-g-3">
        <span>To {payment.to}</span>
      </div>
      <p className="t-meta text-g-3">{payment.limit}</p>
      <Decision onApprove={onApprove} />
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
      {message.payment && <PaymentCard payment={message.payment} onApprove={() => onPaid?.(message.payment!.sent)} />}
      {message.swap && <SwapCard swap={message.swap} onApprove={() => onPaid?.(message.swap!.sent)} />}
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
  if ("swap" in last && last.swap) return { label: "Needs you", detail: "Approve a swap", tone: "text-(--g-st-needs)" }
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
