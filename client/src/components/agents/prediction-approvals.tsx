"use client"

import * as React from "react"
import Link from "next/link"
import { useQueryClient } from "@tanstack/react-query"
import { ShieldCheckIcon } from "lucide-react"

import { Frame, TextButton, type Decide } from "@/components/agents/perps-cards"
import { LiveButton } from "@/components/agents/mode-buttons"
import { BetCard, betOf, chanceText, ModeBadge } from "@/components/agents/prediction-cards"
import {
  PredictionRulesFields,
  predictionDraftOf,
  predictionRulesFrom,
  rulesSummary,
  type PredictionRulesDraft,
} from "@/components/apps/prediction-live"
import { appName } from "@/components/apps/apps-catalog"
import { DrawnCheck } from "@/components/kokonutui/ai-schedule"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useAnimation } from "@/hooks/use-animation"
import type { ApprovalOutput, PredictionRules } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/*
 * What a prediction-market app asks the user to approve: a live bet (when
 * the agent's rules say to ask), and the agent's betting rules (a form to
 * complete). Chosen by the approval's shape, not the tool.
 */

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)

/** A live bet to approve (the backend's BetApproval). */
export interface BetApprovalInput {
  marketId: string
  outcome: string
  amountUsd: number
  bet: {
    venue: string
    venueName: string
    question: string
    outcome: string
    link: string
    amountUsd: number
    /** The average price a share now, 0 to 1. */
    price: number
    shares: number
    payout: number
    /** The most it pays a share: past it, nothing fills. */
    maxPrice: number
    balanceUsd: number
    rules: string[]
    endDate: string | null
  }
}

export function betApprovalOf(input: unknown): BetApprovalInput | null {
  const b = (input as Partial<BetApprovalInput> | null)?.bet
  return b && typeof b.venue === "string" && typeof b.question === "string" && typeof b.amountUsd === "number"
    ? (input as BetApprovalInput)
    : null
}

/** A live bet waiting for the user: what it buys, at what price, and what it pays. Once placed, the bet's card. */
export function BetApproval({
  approval,
  proposal,
  onDecide,
}: {
  approval: ApprovalOutput
  proposal: BetApprovalInput
  onDecide: Decide
}) {
  const [busy, setBusy] = React.useState(false)
  const b = proposal.bet
  const placed = approval.status === "approved" && !approval.error ? betOf(approval.result) : null
  if (placed) return <BetCard bet={placed} />

  const decide = async (approved: boolean) => {
    setBusy(true)
    try {
      await onDecide(approval.approvalId, approved)
    } finally {
      setBusy(false)
    }
  }
  const placing = busy || (approval.status === "approved" && !approval.error && approval.result === undefined)

  let footer: React.ReactNode
  if (approval.status === "approved" && approval.error)
    footer = (
      <span role="alert" title={approval.error} className="min-w-0 flex-1 truncate text-[12px] text-destructive">
        {approval.error}
      </span>
    )
  else if (approval.status === "denied" || approval.status === "expired")
    footer = <span className="min-w-0 flex-1 truncate text-[12px] text-g-3">Not placed. No money moved.</span>
  else
    footer = (
      <>
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <TextButton disabled={placing} onClick={() => void decide(false)}>
            Not now
          </TextButton>
        </span>
        <LiveButton disabled={placing} busy={placing} onClick={() => void decide(true)}>
          Place live bet {money(b.amountUsd)}
        </LiveButton>
      </>
    )

  return (
    <Frame
      state={approval.status}
      venue={b.venue}
      title={`Live bet with real money · ${b.venueName}`}
      aside={<ModeBadge paper={false} />}
      footer={footer}
    >
      <div className="flex flex-col gap-3">
        <a href={b.link} target="_blank" rel="noreferrer" className="text-[14px] leading-5 font-medium text-g-1 hover:underline">
          {b.question}
        </a>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px] tabular-nums">
          <dt className="text-g-3">Backs</dt>
          <dd className="text-right font-medium text-g-1">{b.outcome}</dd>
          <dt className="text-g-3">Pays</dt>
          <dd className="text-right text-g-1">{money(b.amountUsd)} in pUSD</dd>
          <dt className="text-g-3">Price</dt>
          <dd className="text-right text-g-1">
            {chanceText(b.price)} a share · at most {chanceText(b.maxPrice)}
          </dd>
          <dt className="text-g-3">If {b.outcome} wins</dt>
          <dd className="text-right text-(--g-st-done-text)">
            about {money(b.payout)} ({Number(b.shares.toFixed(2))} shares)
          </dd>
          <dt className="text-g-3">If not</dt>
          <dd className="text-right text-g-2">nothing</dd>
          <dt className="text-g-3">Account</dt>
          <dd className="text-right text-g-2">{money(b.balanceUsd)} of pUSD</dd>
        </dl>
        {b.rules.length > 0 && (
          <p className="flex items-start gap-1.5 border-t border-border/60 pt-2.5 t-meta text-g-3">
            <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-primary" />
            Within this agent&apos;s rules: {b.rules.join("; ")}.
          </p>
        )}
      </div>
    </Frame>
  )
}

/** Betting rules an agent proposed (prediction_set_rules) for a venue: what it has, for the user to complete. */
export interface PredictionRulesProposalInput {
  /** The venue's key; Polymarket's older proposals have none. */
  venue?: string
  predictionRules: Partial<PredictionRules>
  missing?: string[]
}

export function predictionRulesProposalOf(input: unknown): PredictionRulesProposalInput | null {
  const r = (input as Partial<PredictionRulesProposalInput> | null)?.predictionRules
  return r && typeof r === "object" && !Array.isArray(r) ? (input as PredictionRulesProposalInput) : null
}

/** Betting rules as a form in the chat: saving them approves them; "Not now" turns them down. */
export function PredictionRulesProposal({
  approval,
  proposal,
  onDecide,
}: {
  approval: ApprovalOutput
  proposal: PredictionRulesProposalInput
  onDecide: Decide
}) {
  const venue = proposal.venue ?? "polymarket"
  const fade = useAnimation("fade")
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [draft, setDraft] = React.useState<PredictionRulesDraft>(() => predictionDraftOf(proposal.predictionRules))
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState<string>()
  const pending = approval.status === "pending"
  const saved = approval.status === "approved" && !approval.error && approval.result !== undefined
  const saving = busy || (approval.status === "approved" && !approval.error && approval.result === undefined)
  const checked = predictionRulesFrom(draft)

  React.useEffect(() => {
    if (saved) void queryClient.invalidateQueries(trpc.predictions.rules.queryFilter({ venue }))
  }, [saved, queryClient, trpc, venue])

  const save = async () => {
    if (!("rules" in checked)) return
    setBusy(true)
    setFailure(undefined)
    try {
      const { maxBetUsd, maxDailyUsd, maxOpenUsd, autonomy } = checked.rules
      // No pause here: the backend keeps one the user already set.
      const ok = await onDecide(approval.approvalId, true, {
        input: { predictionRules: { maxBetUsd, maxDailyUsd, maxOpenUsd, autonomy } },
      })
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
        <span className="truncate">Rules saved · checked before every live bet</span>
        <Link
          href={`/apps/${venue}`}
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
          {"missing" in checked && <span className="truncate t-meta text-g-4">{checked.missing.length} to fill in</span>}
        </span>
        <Button disabled={saving || "missing" in checked} onClick={() => void save()}>
          {saving ? <Spinner data-icon="inline-start" /> : <ShieldCheckIcon data-icon="inline-start" />}
          Save rules
        </Button>
      </>
    )

  const shown = predictionRulesFrom(predictionDraftOf(proposal.predictionRules))
  return (
    <Frame state={approval.status} venue={venue} title={`Betting rules · ${appName(venue)}`} footer={footer}>
      {pending ? (
        <>
          <p className="mb-4 t-side text-g-2">
            How much this agent may bet with real money. It can&apos;t place a live bet until these are set, and every
            one is checked against them. Change anything it filled in.
          </p>
          <PredictionRulesFields draft={draft} onChange={setDraft} disabled={busy} />
          {failure && (
            <p role="alert" className="mt-3 text-[12px] text-destructive">
              {failure}
            </p>
          )}
        </>
      ) : (
        <p className="t-side text-g-2">{"rules" in shown ? rulesSummary(shown.rules) : "Betting rules"}</p>
      )}
    </Frame>
  )
}
