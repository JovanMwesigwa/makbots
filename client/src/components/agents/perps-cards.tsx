"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDownIcon, ShieldCheckIcon, ZapIcon } from "lucide-react"

import { usePanelOpener } from "@/components/agents/panel-opener"
import { AutomateButton } from "@/components/agents/playbook-offer"
import { AppMark } from "@/components/apps/apps-catalog"
import { RulesFields, rulesDraftOf, rulesFrom, type RulesDraft } from "@/components/apps/perps"
import { StrategyStatus } from "@/components/apps/strategies-center"
import { OrderTicket, draftOf, type TicketDraft, type TicketOrder } from "@/components/apps/perps-ticket"
import { DrawnCheck } from "@/components/kokonutui/ai-schedule"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useAnimation } from "@/hooks/use-animation"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { ApprovalOutput, PerpsRules, PositionTicket } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

export type Decide = (approvalId: string, approved: boolean, edit?: { input?: Record<string, unknown> }) => Promise<boolean>

/** The card's frame: a header line, the body, and a footer with its actions (like the other proposal cards). */
export function Frame({
  state,
  venue,
  title,
  aside,
  children,
  footer,
  wide = false,
}: {
  wide?: boolean
  state: string
  venue: string
  title: React.ReactNode
  aside?: React.ReactNode
  children: React.ReactNode
  footer: React.ReactNode
}) {
  return (
    <div data-state={state} className={cn("flex w-full flex-col", wide ? "max-w-xl" : "max-w-md")}>
      <div className="rounded-(--g-r-xl) bg-foreground/[0.04] p-1 ring-1 ring-border/50">
        <div className="flex h-8 items-center justify-between gap-3 px-3 text-[12px] text-g-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <AppMark appKey={venue} className="size-3.5 shrink-0" />
            <span className="truncate">{title}</span>
          </span>
          {aside && <span className="flex shrink-0 items-center gap-1 tabular-nums">{aside}</span>}
        </div>
        <div className="min-w-0 rounded-[calc(var(--g-r-xl)-4px)] bg-background p-3 shadow-xs ring-1 ring-border/70">
          {children}
        </div>
        <div className="flex min-h-12 items-center gap-3 py-1.5 pr-1.5 pl-2">{footer}</div>
      </div>
    </div>
  )
}

/** "View": the strategies panel beside the chat, else the Strategies page. */
const VIEW_LINK =
  "rounded-full px-1.5 py-0.5 text-g-3 outline-hidden transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"

export function TextButton({ className, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "rounded-full px-2 py-1 text-[12px] text-g-3 outline-hidden transition-colors hover:bg-foreground/[0.05] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
}

/** The agent's rules, folded under the ticket: what it's checked against. */
function RulesNote({ rules }: { rules: string[] }) {
  const [open, setOpen] = React.useState(false)
  if (!rules.length) return null
  return (
    <div className="mt-3 border-t border-border/60 pt-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 t-meta text-g-3 outline-hidden hover:text-g-1 focus-visible:text-g-1"
      >
        <ShieldCheckIcon className="size-3.5 text-primary" />
        Checked against your rules
        <ChevronDownIcon className={cn("ml-auto size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="mt-2 flex flex-col gap-0.5 pl-5 t-meta text-g-3">
          {rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * A position an agent proposed, as an order ticket to change before
 * opening, laid out like a trading app: quantity, order type, leverage,
 * TP/SL and the book; Buy / Long or Sell / Short opens it (the proposed
 * side is marked). Checked against the user's rules as they type, and
 * again when it opens. Once decided, the chat shows the usual card with
 * the fill.
 */
export function PositionTicketCard({
  approval,
  market,
  venue,
  venueName,
  rules,
  ticket,
  onDecide,
}: {
  approval: ApprovalOutput
  market: string
  venue: string
  venueName: string
  rules: string[]
  ticket: PositionTicket
  onDecide: Decide
}) {
  const proposed = React.useMemo(() => draftOf(ticket), [ticket])
  const [draft, setDraft] = React.useState<TicketDraft>(proposed)
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState<string>()
  const changed = JSON.stringify({ ...draft, side: proposed.side }) !== JSON.stringify(proposed)
  const m = { name: market, price: ticket.price, szDecimals: ticket.szDecimals, maxLeverage: ticket.maxLeverage }

  const open = async (order: TicketOrder) => {
    setBusy(true)
    setFailure(undefined)
    try {
      // The order as the ticket shows it (the backend checks it again, then opens exactly that).
      const ok = await onDecide(approval.approvalId, true, { input: { order } })
      if (!ok) setFailure("It didn't go through. Check the order and try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame
      state={approval.status}
      venue={venue}
      title={`${market} · ${venueName} perp`}
      aside={<span className={cn("t-meta", proposed.side === "long" ? "text-(--g-st-done-text)" : "text-(--g-danger)")}>
        Proposed {proposed.side} {proposed.leverage}x
      </span>}
      wide
      footer={
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <TextButton disabled={busy} onClick={() => void onDecide(approval.approvalId, false)}>
            Not now
          </TextButton>
          {changed && (
            <TextButton disabled={busy} onClick={() => setDraft(proposed)}>
              Reset to proposed
            </TextButton>
          )}
        </span>
      }
    >
      <OrderTicket
        market={m}
        draft={draft}
        onChange={setDraft}
        onSubmit={(order) => void open(order)}
        available={ticket.available}
        limits={ticket.limits}
        busy={busy}
        proposed={proposed.side}
      />
      {failure && (
        <p role="alert" className="mt-3 t-meta text-(--g-danger)">
          {failure}
        </p>
      )}
      <RulesNote rules={rules} />
    </Frame>
  )
}

/** What hyperliquid_set_rules asks to approve: the rules as far as the agent has them, for the user to complete. */
export interface RulesProposalInput {
  venue: string
  venueName: string
  rules: Partial<PerpsRules>
  missing?: string[]
}

export function rulesProposalOf(input: unknown): RulesProposalInput | null {
  const p = input as Partial<RulesProposalInput> | null
  return p &&
    typeof p.venue === "string" &&
    typeof p.venueName === "string" &&
    p.rules &&
    typeof p.rules === "object" &&
    !Array.isArray(p.rules)
    ? (p as RulesProposalInput)
    : null
}

/** The rules in a line each, once saved. */
function rulesLines(r: Partial<PerpsRules>): string[] {
  return [
    r.markets?.length ? `Markets: ${r.markets.join(", ")}` : null,
    r.sides ? `Sides: ${r.sides === "both" ? "long and short" : `${r.sides} only`}` : null,
    r.marginMode ? `Margin: ${r.marginMode}` : null,
    r.maxLeverage ? `Leverage: up to ${r.maxLeverage}x` : null,
    r.maxPositionUsd ? `A position: up to $${r.maxPositionUsd}` : null,
    r.maxTotalUsd ? `All positions: up to $${r.maxTotalUsd}${r.maxOpenPositions ? `, ${r.maxOpenPositions} open` : ""}` : null,
    r.dailyLossUsd ? `Daily loss limit: $${r.dailyLossUsd}` : null,
    r.requireStopLoss !== undefined ? `Stop loss: ${r.requireStopLoss ? "required" : "optional"}` : null,
    r.maxLossPerTradeUsd ? `A trade: lose at most $${r.maxLossPerTradeUsd}` : null,
    r.strategy ? `Strategy: ${r.strategy}` : null,
    r.autonomy ? `Autonomy: ${r.autonomy === "ask" ? "asks first" : "autopilot"}` : null,
  ].filter((l): l is string => !!l)
}

/**
 * Trading rules an agent proposed, as a form in the chat: prefilled with
 * what the user said, every other field theirs to fill in. Saving them is
 * approving them; "Not now" turns them down.
 */
export function RulesProposal({
  approval,
  proposal,
  onDecide,
}: {
  approval: ApprovalOutput
  proposal: RulesProposalInput
  onDecide: Decide
}) {
  const fade = useAnimation("fade")
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [draft, setDraft] = React.useState<RulesDraft>(() => rulesDraftOf(proposal.rules))
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState<string>()
  const pending = approval.status === "pending"
  const saved = approval.status === "approved" && !approval.error && approval.result !== undefined
  const saving = busy || (approval.status === "approved" && !approval.error && approval.result === undefined)
  const checked = rulesFrom(draft)

  React.useEffect(() => {
    if (saved) void queryClient.invalidateQueries(trpc.hyperliquid.rules.queryFilter())
  }, [saved, queryClient, trpc])

  const save = async () => {
    if (!("rules" in checked)) return
    setBusy(true)
    setFailure(undefined)
    try {
      // A new set isn't paused; the backend keeps a pause the user already set.
      const ok = await onDecide(approval.approvalId, true, { input: { rules: { ...checked.rules, paused: false } } })
      if (!ok) setFailure("Couldn't save them. Check the rules and try again.")
    } finally {
      setBusy(false)
    }
  }

  let footer: React.ReactNode
  if (saved)
    footer = (
      <span key="saved" {...fade} className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px] text-g-2">
        <DrawnCheck />
        <span className="truncate">Rules saved · checked before every new position</span>
        <Link
          href="/apps/hyperliquid"
          className="ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-g-3 outline-hidden transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          View
        </Link>
      </span>
    )
  else if (approval.status === "approved" && approval.error)
    footer = (
      <span role="alert" title={approval.error} className="min-w-0 flex-1 truncate text-[12px] text-destructive">
        {approval.error}
      </span>
    )
  else if (approval.status === "denied" || approval.status === "expired")
    footer = <span className="min-w-0 flex-1 truncate text-[12px] text-g-3">Not set.</span>
  else
    footer = (
      <>
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <TextButton disabled={busy} onClick={() => void onDecide(approval.approvalId, false)}>
            Not now
          </TextButton>
          {"missing" in checked && (
            <span className="truncate t-meta text-g-4">
              {checked.missing.length} to fill in
            </span>
          )}
        </span>
        <Button disabled={saving || "missing" in checked} onClick={() => void save()}>
          {saving ? <Spinner data-icon="inline-start" /> : <ShieldCheckIcon data-icon="inline-start" />}
          Save rules
        </Button>
      </>
    )

  return (
    <Frame
      state={approval.status}
      venue={proposal.venue}
      title={`Trading rules · ${proposal.venueName}`}
      footer={footer}
    >
      {pending ? (
        <>
          <p className="mb-4 t-side text-g-2">
            How this agent may trade. It can&apos;t open a position until these are set, and every one is checked
            against them. Change anything it filled in.
          </p>
          <RulesFields draft={draft} onChange={setDraft} disabled={busy} />
          {failure && (
            <p role="alert" className="mt-3 text-[12px] text-destructive">
              {failure}
            </p>
          )}
        </>
      ) : (
        <ul className="flex flex-col gap-1 t-side text-g-2">
          {rulesLines(proposal.rules).map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
    </Frame>
  )
}

/** A strategy to approve (hyperliquid_create_strategy when the user asked to be asked): its lines in words. */
export interface StrategyProposalInput {
  venue: string
  venueName: string
  strategy: { market: string; side: "long" | "short"; paper?: boolean }
  words: string[]
}

export function strategyProposalOf(input: unknown): StrategyProposalInput | null {
  const p = input as Partial<StrategyProposalInput> | null
  return p &&
    typeof p.venue === "string" &&
    typeof p.venueName === "string" &&
    p.strategy &&
    typeof p.strategy === "object" &&
    typeof p.strategy.market === "string" &&
    Array.isArray(p.words)
    ? (p as StrategyProposalInput)
    : null
}

/** A strategy started (on autopilot, or once approved): its id and lines in words. */
export interface StrategyStarted {
  strategyId: string
  strategy: string[]
}

export function strategyStartedOf(output: unknown): StrategyStarted | null {
  const o = output as Partial<StrategyStarted> | null
  return o && typeof o.strategyId === "string" && Array.isArray(o.strategy) ? (o as StrategyStarted) : null
}

/**
 * A rule-based strategy in the chat: what it waits for and opens, in
 * words. Proposed (the user chose to be asked): start it or not. Started:
 * its live status, and cancel.
 */
export function StrategyCard({
  venue = "hyperliquid",
  venueName = "Hyperliquid",
  words,
  paper,
  approval,
  started,
  onDecide,
}: {
  venue?: string
  venueName?: string
  words: string[]
  paper: boolean
  /** Asked to approve (ask first). */
  approval?: ApprovalOutput
  /** Started: on autopilot, or once approved. */
  started?: StrategyStarted
  onDecide?: Decide
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [busy, setBusy] = React.useState(false)
  const openPanel = usePanelOpener()
  const list = useQuery({ ...trpc.hyperliquid.strategies.queryOptions(), enabled: !!started })
  const live = started ? list.data?.strategies.find((s) => s.id === started.strategyId) : undefined
  const cancel = useMutation(
    trpc.hyperliquid.cancelStrategy.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.hyperliquid.strategies.queryFilter()),
      onError: (error) => toast.add({ title: "Couldn't cancel it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const decide = async (approved: boolean) => {
    if (!approval || !onDecide) return
    setBusy(true)
    try {
      await onDecide(approval.approvalId, approved)
    } finally {
      setBusy(false)
    }
  }

  let footer: React.ReactNode
  if (approval?.status === "pending")
    footer = (
      <>
        <span className="flex min-w-0 flex-1 items-center">
          <TextButton disabled={busy} onClick={() => void decide(false)}>
            Not now
          </TextButton>
        </span>
        <Button disabled={busy} onClick={() => void decide(true)}>
          {busy ? <Spinner data-icon="inline-start" /> : <ZapIcon data-icon="inline-start" />}
          Start strategy
        </Button>
      </>
    )
  else if (approval && approval.status === "approved" && approval.error)
    footer = (
      <span role="alert" title={approval.error} className="min-w-0 flex-1 truncate text-[12px] text-destructive">
        {approval.error}
      </span>
    )
  else if (approval && (approval.status === "denied" || approval.status === "expired"))
    footer = <span className="min-w-0 flex-1 truncate text-[12px] text-g-3">Not started.</span>
  else
    footer = (
      <span className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px] text-g-2">
        {live ? <StrategyStatus status={live.status} /> : <DrawnCheck />}
        <span className="truncate">
          {live && live.status !== "active" ? (live.note ?? "Started") : "Watching the price every 15 seconds"}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {live && <AutomateButton what={`this ${live.paper ? "paper " : ""}${live.side} strategy on ${live.market}`} />}
          {live && (live.status === "active" || live.status === "open") && (
            <TextButton disabled={cancel.isPending} onClick={() => cancel.mutate({ id: live.id })}>
              {live.status === "open" && !live.paper ? "Stop trailing" : "Cancel"}
            </TextButton>
          )}
          {openPanel ? (
            <button type="button" className={VIEW_LINK} onClick={() => openPanel("strategies")}>
              View
            </button>
          ) : (
            <Link href="/apps/trading_strategies" className={VIEW_LINK}>
              View
            </Link>
          )}
        </span>
      </span>
    )

  return (
    <Frame
      state={approval?.status ?? "approved"}
      venue={venue}
      title={`${paper ? "Paper strategy" : "Strategy"} · ${venueName}`}
      footer={footer}
    >
      <ul className="flex flex-col gap-1 t-side text-g-2">
        {words.map((l, i) => (
          <li key={l} className={cn(i === 0 && "t-label text-g-1")}>
            {l}
          </li>
        ))}
      </ul>
    </Frame>
  )
}
