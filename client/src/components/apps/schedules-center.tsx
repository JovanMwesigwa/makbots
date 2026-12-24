"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarClockIcon, ChevronDownIcon, MessageSquareIcon, PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react"
import posthog from "posthog-js"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { TimingFields, timingDraftOf, timingOf, type TimingDraft } from "@/components/apps/schedule-fields"
import { useWorkspace } from "@/components/agents/use-workspace"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { PaperTabs } from "@/components/ui/paper-tabs"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, Schedule, ScheduleRun, ScheduleRunOutcome } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/** A row of a flat list, divided by a line. */
const ROW = "border-border/60 not-last:border-b"
/** Eases to its height (and fades) as it opens and closes. */
const PANEL =
  "h-(--collapsible-panel-height) overflow-hidden opacity-100 transition-[height,opacity] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none"

const OUTCOMES: Record<ScheduleRunOutcome, { label: string; dot: string }> = {
  running: { label: "Running", dot: "bg-primary" },
  waiting: { label: "Waiting on you", dot: "bg-amber-500" },
  done: { label: "Done", dot: "bg-emerald-500" },
  failed: { label: "Failed", dot: "bg-destructive" },
  stopped: { label: "Stopped", dot: "bg-g-4" },
  skipped: { label: "Skipped", dot: "bg-g-4" },
}

/** The agent filter's "All agents". */
const ALL = "all"

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** "Today 18:30", "Tomorrow 08:00", "Mon 7 Dec 08:00". */
function when(iso: string): string {
  const date = new Date(iso)
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  const day = (d: Date) => d.toDateString()
  const today = new Date()
  const tomorrow = new Date(today.getTime() + 86_400_000)
  const yesterday = new Date(today.getTime() - 86_400_000)
  if (day(date) === day(today)) return `Today ${time}`
  if (day(date) === day(tomorrow)) return `Tomorrow ${time}`
  if (day(date) === day(yesterday)) return `Yesterday ${time}`
  return `${date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} ${time}`
}

/**
 * The Schedules app: every schedule the user has, which agent runs each,
 * and how its runs went; making, editing, pausing, running and deleting
 * them. Each run is a message from the user to the agent, in the
 * schedule's own chat.
 */
export function SchedulesCenter() {
  const trpc = useTRPC()
  const { organisation, agents } = useWorkspace()
  const organisationId = organisation.id
  const list = useQuery(trpc.schedules.list.queryOptions({ organisationId }))
  const [agentFilter, setAgentFilter] = React.useState<string | null>(null)
  const [editing, setEditing] = React.useState<Schedule | "new" | null>(null)

  const schedules = list.data ?? []
  /** The agents running schedules, with how many each. */
  const managing = agents
    .map((agent) => ({ agent, count: schedules.filter((s) => s.agent.id === agent.id).length }))
    .filter((a) => a.count > 0)
  const shown = agentFilter ? schedules.filter((s) => s.agent.id === agentFilter) : schedules

  return (
    <section className="flex flex-col gap-3" aria-labelledby="schedules">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="schedules" className="flex items-baseline gap-2 t-label text-g-1">
            Your schedules
            {schedules.length > 0 && <span className="t-meta text-g-3 tabular-nums">{schedules.length}</span>}
          </h2>
          <p className="t-side text-g-3">Each run is a message from you to the agent, in its own chat.</p>
        </div>
        {schedules.length > 0 && (
          <Button onClick={() => setEditing("new")} disabled={agents.length === 0}>
            <PlusIcon data-icon="inline-start" />
            New schedule
          </Button>
        )}
      </div>

      {managing.length > 1 && (
        <nav aria-label="Agents" className="flex min-w-0">
          <PaperTabs
            label="Agents"
            tabs={[
              { value: ALL, label: "All agents" },
              ...managing.map(({ agent, count }) => ({
                value: agent.id,
                label: displayName(agent.name),
                leading: <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-5" />,
                trailing: <span className="t-meta text-g-3 tabular-nums">{count}</span>,
              })),
            ]}
            value={agentFilter ?? ALL}
            onValueChange={(value) => setAgentFilter(value === ALL ? null : value)}
          />
        </nav>
      )}

      {list.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : schedules.length === 0 ? (
        <Empty className="rounded-(--g-r-xl) border border-dashed border-border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClockIcon />
            </EmptyMedia>
            <EmptyTitle>No schedules yet</EmptyTitle>
            <EmptyDescription>Tell an agent what to do and when. It runs on its own, in your time zone.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setEditing("new")} disabled={agents.length === 0}>
              <PlusIcon data-icon="inline-start" />
              New schedule
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {shown.map((schedule) => (
            <ScheduleRow
              key={schedule.id}
              schedule={schedule}
              organisationId={organisationId}
              onEdit={() => setEditing(schedule)}
            />
          ))}
        </ul>
      )}

      <ScheduleDialog
        key={editing === "new" ? "new" : (editing?.id ?? "closed")}
        open={editing !== null}
        schedule={editing === "new" ? null : editing}
        agents={agents}
        organisationId={organisationId}
        onClose={() => setEditing(null)}
      />
    </section>
  )
}

/** The schedule list's cache, after a change: the one schedule replaced, or all read again. */
function useSchedulesCache(organisationId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = trpc.schedules.list.queryKey({ organisationId })
  return {
    put: (schedule: Schedule) =>
      queryClient.setQueryData(key, (old: Schedule[] | undefined) =>
        old?.some((s) => s.id === schedule.id) ? old.map((s) => (s.id === schedule.id ? schedule : s)) : [schedule, ...(old ?? [])],
      ),
    refresh: () => queryClient.invalidateQueries({ queryKey: key }),
  }
}

/** One schedule: its agent, timetable and what's next; it opens onto its instruction, runs and actions. */
function ScheduleRow({
  schedule,
  organisationId,
  onEdit,
}: {
  schedule: Schedule
  organisationId: string
  onEdit: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const cache = useSchedulesCache(organisationId)
  const [open, setOpen] = React.useState(false)
  const ids = { organisationId, id: schedule.id }
  const runs = useQuery({ ...trpc.schedules.runs.queryOptions(ids), enabled: open })
  const failed = (title: string) => (error: unknown) =>
    toast.add({ title, description: errorInfo(error).message, type: "error" })

  const pause = useMutation(
    trpc.schedules.update.mutationOptions({ onSuccess: cache.put, onError: failed("Couldn't change it") }),
  )
  const runNow = useMutation(
    trpc.schedules.runNow.mutationOptions({
      onSuccess: (run) => {
        void cache.refresh()
        void queryClient.invalidateQueries({ queryKey: trpc.schedules.runs.queryKey(ids) })
        if (run.outcome === "skipped" || run.outcome === "failed")
          toast.add({ title: "It didn't run", description: run.note ?? undefined, type: "error" })
        else toast.add({ title: "Running now", type: "success" })
      },
      onError: failed("Couldn't run it"),
    }),
  )
  const remove = useMutation(
    trpc.schedules.remove.mutationOptions({
      onSuccess: () => {
        void cache.refresh()
        toast.add({ title: "Schedule deleted", type: "success" })
      },
      onError: failed("Couldn't delete it"),
    }),
  )

  const name = displayName(schedule.agent.name)
  const status =
    schedule.status === "paused"
      ? "Paused"
      : schedule.status === "done"
        ? "Done"
        : schedule.nextRunAt
          ? `Next ${when(schedule.nextRunAt)}`
          : null

  return (
    <li className={ROW}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex w-full items-center gap-3 rounded-lg px-2 py-3.5">
          <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-3 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50">
            <AgentAvatar name={schedule.agent.name} avatar={schedule.agent.avatar} className="size-9" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate t-label text-g-1">{schedule.name}</span>
              <span className="truncate t-meta text-g-3">
                {schedule.summary} · {name}
              </span>
            </span>
            <span className="hidden shrink-0 flex-col items-end gap-0.5 sm:flex">
              {status && (
                <span className={cn("t-meta", schedule.status === "active" ? "text-g-2" : "text-g-3")}>{status}</span>
              )}
              {schedule.lastRun && <Outcome outcome={schedule.lastRun.outcome} />}
            </span>
            <ChevronDownIcon
              className={cn("size-4 shrink-0 text-g-3 transition-transform motion-reduce:transition-none", open && "rotate-180")}
            />
          </CollapsibleTrigger>
          <Switch
            aria-label={schedule.status === "paused" ? `Resume ${schedule.name}` : `Pause ${schedule.name}`}
            checked={schedule.status === "active"}
            disabled={schedule.status === "done" || pause.isPending}
            onCheckedChange={(on) => pause.mutate({ ...ids, paused: !on })}
          />
        </div>

        <CollapsibleContent className={PANEL}>
          <div className="flex flex-col gap-4 px-2 pb-4 pl-14">
            {schedule.pausedReason && (
              <p className="rounded-(--g-r-lg) bg-amber-500/10 px-3 py-2 t-side text-g-1">{schedule.pausedReason}</p>
            )}
            <p className="t-side whitespace-pre-wrap text-g-2">{schedule.instruction}</p>
            {status && <p className="t-meta text-g-3 sm:hidden">{status}</p>}

            <div className="flex flex-col gap-1.5">
              <h3 className="t-meta text-g-3">Recent runs</h3>
              {runs.isPending ? (
                <Skeleton className="h-5 w-48" />
              ) : !runs.data?.length ? (
                <p className="t-side text-g-3">Hasn&apos;t run yet.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {runs.data.slice(0, 5).map((run) => (
                    <RunLine key={run.id} run={run} />
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => runNow.mutate(ids)} disabled={runNow.isPending}>
                {runNow.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                Run now
              </Button>
              <Button size="sm" variant="secondary" onClick={onEdit}>
                <PencilIcon data-icon="inline-start" />
                Edit
              </Button>
              {schedule.conversationId && (
                <Button
                  size="sm"
                  variant="secondary"
                  nativeButton={false}
                  render={<Link href={`/agents/${schedule.agent.id}?c=${schedule.conversationId}`} />}
                >
                  <MessageSquareIcon data-icon="inline-start" />
                  Open chat
                </Button>
              )}
              <AlertDialog>
                <AlertDialogTrigger render={<Button size="sm" variant="ghost" disabled={remove.isPending} />}>
                  <Trash2Icon data-icon="inline-start" />
                  Delete
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete “{schedule.name}”?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {name} stops running it. Its chat stays, with what its runs did.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => remove.mutate(ids)}>
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

function Outcome({ outcome }: { outcome: ScheduleRunOutcome }) {
  const { label, dot } = OUTCOMES[outcome]
  return (
    <span className="flex items-center gap-1.5 t-meta text-g-3">
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </span>
  )
}

function RunLine({ run }: { run: ScheduleRun }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 t-side">
      <span className="text-g-2 tabular-nums">{when(run.at)}</span>
      <Outcome outcome={run.outcome} />
      {run.manual && <span className="t-meta text-g-4">Run now</span>}
      {run.note && <span className="w-full t-meta text-g-3">{run.note}</span>}
    </li>
  )
}

/** The form's fields, as typed; turned into the API's on save. */
interface Draft extends TimingDraft {
  agentId: string
  name: string
  instruction: string
}

function draftOf(schedule: Schedule | null, agents: Agent[]): Draft {
  return {
    agentId: schedule?.agent.id ?? agents[0]?.id ?? "",
    name: schedule?.name ?? "",
    instruction: schedule?.instruction ?? "",
    ...timingDraftOf(schedule),
  }
}

/** Making a schedule, or editing one: who, what, and when. */
function ScheduleDialog({
  open,
  schedule,
  agents,
  organisationId,
  onClose,
}: {
  open: boolean
  schedule: Schedule | null
  agents: Agent[]
  organisationId: string
  onClose: () => void
}) {
  const trpc = useTRPC()
  const cache = useSchedulesCache(organisationId)
  const [draft, setDraft] = React.useState(() => draftOf(schedule, agents))
  const [error, setError] = React.useState<string | null>(null)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  // An existing schedule keeps its zone; a new one is where the user is.
  const timeZone = schedule?.timeZone ?? browserZone()

  const saved = (result: Schedule) => {
    cache.put(result)
    void cache.refresh()
    toast.add({ title: schedule ? "Schedule saved" : "Schedule created", type: "success" })
    onClose()
  }
  const create = useMutation(
    trpc.schedules.create.mutationOptions({
      onSuccess: (result) => {
        posthog.capture("schedule_created", { repeat: result.repeat, agent_id: result.agent.id })
        saved(result)
      },
    }),
  )
  const update = useMutation(trpc.schedules.update.mutationOptions({ onSuccess: saved }))
  const pending = create.isPending || update.isPending

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    const checked = timingOf(draft)
    if ("error" in checked) return setError(checked.error)
    const timing = { ...checked.timing, timeZone }
    const body = { agentId: draft.agentId, name: draft.name.trim(), instruction: draft.instruction.trim(), ...timing }
    const onError = (e: unknown) => setError(errorInfo(e).message)
    if (schedule) update.mutate({ organisationId, id: schedule.id, ...body }, { onError })
    else create.mutate({ organisationId, ...body }, { onError })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{schedule ? "Edit schedule" : "New schedule"}</DialogTitle>
            <DialogDescription>Times are in {timeZone.replace(/_/g, " ")}.</DialogDescription>
          </DialogHeader>

          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="schedule-agent">Agent</FieldLabel>
              <NativeSelect
                id="schedule-agent"
                className="w-full"
                value={draft.agentId}
                onChange={(e) => set("agentId", e.target.value)}
              >
                {agents.map((a) => (
                  <NativeSelectOption key={a.id} value={a.id}>
                    {displayName(a.name)} · {a.role}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="schedule-name">Name</FieldLabel>
              <Input
                id="schedule-name"
                required
                maxLength={80}
                placeholder="Morning inbox"
                value={draft.name}
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="schedule-instruction">What to do</FieldLabel>
              <Textarea
                id="schedule-instruction"
                required
                maxLength={2000}
                rows={3}
                placeholder="Summarise my unread email and flag anything urgent."
                value={draft.instruction}
                onChange={(e) => set("instruction", e.target.value)}
              />
            </Field>

            <TimingFields id="schedule" draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
          </FieldGroup>

          {error && <FieldError>{error}</FieldError>}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !draft.agentId}>
              {pending && <Spinner data-icon="inline-start" />}
              {schedule ? "Save" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
