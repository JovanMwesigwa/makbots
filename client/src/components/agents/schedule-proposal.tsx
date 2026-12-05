"use client"

import * as React from "react"
import Link from "next/link"
import { useQueryClient } from "@tanstack/react-query"
import { CalendarClockIcon, GlobeIcon } from "lucide-react"

import { summaryOf, TimingFields, timingDraftOf, timingOf, upcomingOf, type TimingDraft } from "@/components/apps/schedule-fields"
import { BookButton, DateBadge, DrawnCheck } from "@/components/kokonutui/ai-schedule"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useAnimation } from "@/hooks/use-animation"
import type { ApprovalOutput, ScheduleRepeat } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

type Decide = (approvalId: string, approved: boolean, edit?: { input?: Record<string, unknown> }) => Promise<boolean>

/** What schedule_create stores (the approval's input): the schedule proposed. */
export interface Proposal {
  name: string
  instruction: string
  repeat: ScheduleRepeat
  runAt?: string
  time?: string
  days?: number[]
  dayOfMonth?: number
  everyMinutes?: number
  timeZone: string
}

export function proposalOf(input: unknown): Proposal | null {
  const p = input as Partial<Proposal> | null
  return p && typeof p.name === "string" && typeof p.instruction === "string" && typeof p.repeat === "string"
    ? (p as Proposal)
    : null
}

/** What it says once created (the approval's result). */
interface Created {
  nextRunAt?: string | null
}

interface Draft extends TimingDraft {
  name: string
  instruction: string
}

const draftOf = (p: Proposal): Draft => ({ name: p.name, instruction: p.instruction, ...timingDraftOf(p) })

const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
const weekday = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short" })

/** "CET": the zone's short name. */
function zoneOf(timeZone: string) {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: "short" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value
  } catch {
    return undefined
  }
}

/**
 * A schedule an agent proposed in the chat (schedule_create): what it'll do
 * and when, with its next runs, to change if they like and create. Nothing
 * runs until they do; "Not now" turns it down.
 */
export function ScheduleProposal({
  approval,
  proposal,
  onDecide,
}: {
  approval: ApprovalOutput
  proposal: Proposal
  onDecide: Decide
}) {
  const id = React.useId()
  const fade = useAnimation("fade")
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [draft, setDraft] = React.useState(() => draftOf(proposal))
  const [editing, setEditing] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState<string>()

  const pending = approval.status === "pending"
  // Once answered, it's as stored: with the user's changes.
  const shown = pending ? draft : draftOf(proposal)
  const created = approval.status === "approved" && !approval.error && approval.result !== undefined
  const creating = busy || (approval.status === "approved" && !approval.error && approval.result === undefined)
  const next = created ? (approval.result as Created).nextRunAt : undefined
  const upcoming = upcomingOf(shown)
  const zone = zoneOf(proposal.timeZone)

  // The Schedules app shows it.
  React.useEffect(() => {
    if (created) void queryClient.invalidateQueries(trpc.schedules.list.queryFilter())
  }, [created, queryClient, trpc])

  const change = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setFailure(undefined)
  }

  const create = async () => {
    const name = draft.name.trim()
    const instruction = draft.instruction.trim()
    if (!name) return setFailure("Give it a name.")
    if (!instruction) return setFailure("Give it something to do.")
    const checked = timingOf(draft)
    if ("error" in checked) return setFailure(checked.error)
    setBusy(true)
    setFailure(undefined)
    try {
      const ok = await onDecide(approval.approvalId, true, { input: { name, instruction, ...checked.timing } })
      if (!ok) setFailure("Couldn't create it. Try again.")
    } finally {
      setBusy(false)
    }
  }

  let status: React.ReactNode = null
  if (created)
    status = (
      <span key="created" {...fade} className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px] text-g-2">
        <DrawnCheck />
        <span className="truncate">
          Scheduled{next && ` · Next ${weekday(new Date(next))} ${clock(new Date(next))}`}
        </span>
        <Link
          href="/apps/schedules"
          className="ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-g-3 outline-hidden transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          View
        </Link>
      </span>
    )
  else if (approval.status === "approved" && approval.error)
    status = (
      <span key="error" {...fade} role="alert" title={approval.error} className="min-w-0 flex-1 truncate text-[12px] text-destructive">
        {approval.error}
      </span>
    )
  else if (approval.status === "denied" || approval.status === "expired")
    status = (
      <span key="declined" {...fade} className="min-w-0 flex-1 truncate text-[12px] text-g-3">
        Not scheduled.
      </span>
    )
  if (pending && !status)
    status = (
      <span key="actions" {...fade} className="flex min-w-0 flex-1 items-center gap-1 text-[12px] text-g-3">
        <TextButton disabled={busy} onClick={() => void onDecide(approval.approvalId, false)}>
          Not now
        </TextButton>
        <TextButton disabled={busy} onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
          {editing ? "Done" : "Customise"}
        </TextButton>
      </span>
    )

  return (
    <div data-state={approval.status} className="flex w-full max-w-md flex-col">
      <div className="rounded-(--g-r-xl) bg-foreground/[0.04] p-1 ring-1 ring-border/50">
        <div className="flex h-8 items-center justify-between gap-3 px-3 text-[12px] text-g-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <CalendarClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">New schedule</span>
          </span>
          {zone && (
            <span className="flex shrink-0 items-center gap-1">
              <GlobeIcon aria-hidden="true" className="size-3" />
              Your time · {zone}
            </span>
          )}
        </div>

        <div className="min-w-0 rounded-[calc(var(--g-r-xl)-4px)] bg-background p-3 shadow-xs ring-1 ring-border/70">
          <p className="truncate text-[13.5px] font-medium text-g-1">{shown.name || "Untitled"}</p>
          <p className="mt-0.5 truncate text-[12px] text-g-3">{summaryOf(shown)}</p>
          <p className="mt-2 line-clamp-3 text-[12.5px] text-g-2">{shown.instruction}</p>

          {!created && upcoming.length > 0 && (
            <ul aria-label="Next runs" className="mt-3 flex flex-wrap gap-3">
              {upcoming.map((at, i) => (
                <li key={at.getTime()} className="flex items-center gap-2">
                  <DateBadge
                    month={at.toLocaleDateString(undefined, { month: "short" })}
                    day={at.getDate()}
                    active={i === 0 && pending}
                  />
                  <span className="flex flex-col text-[11.5px] leading-4">
                    <span className="text-g-2">{weekday(at)}</span>
                    <span className="text-g-3 tabular-nums">{clock(at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {failure && pending && (
            <p role="alert" className="mt-3 text-[12px] text-destructive">
              {failure}
            </p>
          )}

          {/* Opens under it to change it: eases to its height. */}
          <div
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
              editing && pending ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
            )}
          >
            <div className="min-h-0 overflow-hidden" inert={!(editing && pending)}>
              <FieldGroup className="mt-4 gap-4 border-t border-border/60 px-px pt-4 pb-px">
                <Field>
                  <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
                  <Input
                    id={`${id}-name`}
                    maxLength={80}
                    value={draft.name}
                    onChange={(e) => change({ name: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-instruction`}>What to do</FieldLabel>
                  <Textarea
                    id={`${id}-instruction`}
                    maxLength={2000}
                    rows={3}
                    value={draft.instruction}
                    onChange={(e) => change({ instruction: e.target.value })}
                  />
                </Field>
                <TimingFields id={id} draft={draft} onChange={change} />
              </FieldGroup>
            </div>
          </div>
        </div>

        <div className="flex min-h-12 items-center gap-3 py-1.5 pr-1.5 pl-2">
          {status}
          {(pending || creating) && !created && (
            <BookButton busy={creating} label="Create" onClick={() => void create()} />
          )}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {creating ? "Creating the schedule" : created ? "Scheduled" : ""}
      </p>
    </div>
  )
}

function TextButton({ className, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "rounded-full px-1.5 py-0.5 text-g-3 outline-hidden transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
}
