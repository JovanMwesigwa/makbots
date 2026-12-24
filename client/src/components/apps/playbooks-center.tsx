"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  BookOpenIcon,
  CandlestickChartIcon,
  ChevronDownIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ShieldIcon,
  SparklesIcon,
  SunriseIcon,
  Trash2Icon,
  TrendingUpIcon,
} from "lucide-react"
import posthog from "posthog-js"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { PlaybookBuilder } from "@/components/apps/playbook-builder"
import { DescribePlaybookDialog } from "@/components/apps/playbook-describe"
import { DeliveryFields, deliveryOf, deliveryWords } from "@/components/apps/playbook-delivery"
import { EditPlaybookDialog } from "@/components/apps/playbook-edit"
import { TradingStrategiesSection } from "@/components/apps/trading-strategies-section"
import {
  everyWords,
  FieldControl,
  fieldLabel,
  PriceMoves,
  StatusBadge,
  SelectField,
  MODES,
  Segmented,
  SettingRow,
  SettingRows,
  StepTable,
  VENUE_WORDS,
  WEEKDAYS,
} from "@/components/apps/playbook-controls"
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { PaperTabs } from "@/components/ui/paper-tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, Playbook, PlaybookCard, PlaybookField, PlaybookInfo, PlaybookMode } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "strategies", label: "Strategies" },
  { id: "trade", label: "Trade" },
  { id: "invest", label: "Invest" },
  { id: "protect", label: "Protect" },
  { id: "informed", label: "Stay informed" },
  { id: "yours", label: "Yours" },
] as const
type Category = (typeof CATEGORIES)[number]["id"]

const ICONS: Record<PlaybookInfo["category"], React.ComponentType<{ className?: string }>> = {
  invest: TrendingUpIcon,
  protect: ShieldIcon,
  informed: SunriseIcon,
  trade: CandlestickChartIcon,
}


const PANEL =
  "h-(--collapsible-panel-height) overflow-hidden opacity-100 transition-[height,opacity] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none"

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** "Today 18:30", "Mon 7 Dec 08:00". */
function when(iso: string): string {
  const date = new Date(iso)
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  if (date.toDateString() === new Date().toDateString()) return `Today ${time}`
  return `${date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} ${time}`
}

/**
 * Playbooks, a tab of Apps: ready-made strategies to give an agent (the
 * gallery), and the ones the user's agents are running. Each starts in
 * practice: real prices, pretend trades, reported in its own chat.
 */
export function PlaybooksCenter({ query }: { query: string }) {
  const trpc = useTRPC()
  const { organisation, agents } = useWorkspace()
  const organisationId = organisation.id
  const catalog = useQuery(trpc.playbooks.catalog.queryOptions({ organisationId }))
  const list = useQuery(trpc.playbooks.list.queryOptions({ organisationId }))
  const [category, setCategory] = React.useState<Category>("all")
  const [opened, setOpened] = React.useState<PlaybookInfo | null>(null)
  /** The builder: open for a new playbook, or one of the user's own to change. */
  const [building, setBuilding] = React.useState<PlaybookInfo | "new" | null>(null)
  /** "Create playbook": in words, with an agent, first; the builder from there. */
  const [describing, setDescribing] = React.useState(false)
  const queryClient = useQueryClient()
  const catalogKey = trpc.playbooks.catalog.queryKey({ organisationId })

  const q = query.trim().toLowerCase()
  const all = catalog.data ?? []
  const hasOwn = all.some((p) => p.custom)
  const shown = all.filter(
    (p) =>
      (category === "all" || (category === "yours" ? !!p.custom : p.category === category)) &&
      (!q || `${p.name} ${p.summary}`.toLowerCase().includes(q)),
  )
  const running = list.data ?? []

  return (
    <div className="flex flex-col gap-6">
      {running.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="running-playbooks">
          <h2 id="running-playbooks" className="flex items-baseline gap-2 t-label text-g-1">
            Your playbooks <span className="t-meta text-g-3 tabular-nums">{running.length}</span>
          </h2>
          <ul className="glass-card flex flex-col rounded-(--g-r-2xl) border border-border p-2 shadow-xs">
            {running.map((playbook) => (
              <PlaybookRow key={playbook.id} playbook={playbook} organisationId={organisationId} />
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="playbook-gallery">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 id="playbook-gallery" className="t-label text-g-1">
              Playbooks
            </h2>
            <p className="t-side text-g-3">
              Strategies an agent runs for you, ready-made or your own. Trading ones watch the markets and, when they
              fire, your agent decides: it can just tell you, trade on paper, or trade live within your rules.
            </p>
          </div>
          <Button onClick={() => setDescribing(true)}>
            <PlusIcon data-icon="inline-start" />
            Create playbook
          </Button>
        </div>
        <nav aria-label="Playbook kinds" className="flex min-w-0">
          <PaperTabs
            label="Playbook kinds"
            tabs={CATEGORIES.filter((c) => c.id !== "yours" || hasOwn).map((c) => ({ value: c.id, label: c.label }))}
            value={category}
            onValueChange={setCategory}
          />
        </nav>
        {category === "strategies" ? (
          <TradingStrategiesSection query={query} />
        ) : catalog.isPending ? (
          <div className="glass-card flex flex-col gap-1 rounded-(--g-r-2xl) border border-border p-2 shadow-xs">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 rounded-(--g-r-xl)" />
            ))}
          </div>
        ) : catalog.isError ? (
          <p className="py-10 text-center t-side text-g-3">Playbooks couldn&apos;t be loaded. Try again in a moment.</p>
        ) : shown.length === 0 ? (
          <p className="py-10 text-center t-side text-g-3">
            {q ? `No playbooks match “${query.trim()}”.` : "No playbooks here yet."}
          </p>
        ) : (
          <ul className="glass-card flex flex-col gap-1 rounded-(--g-r-2xl) border border-border p-2 shadow-xs">
            {shown.map((playbook, index) => (
              <GalleryRow
                key={playbook.key}
                playbook={playbook}
                index={index}
                using={
                  running.filter((r) => (playbook.custom ? r.customId === playbook.custom.id : r.template === playbook.key))
                    .length
                }
                onOpen={() => setOpened(playbook)}
              />
            ))}
          </ul>
        )}
      </section>

      <StartDialog
        key={opened?.key ?? "closed"}
        playbook={opened}
        agents={agents}
        organisationId={organisationId}
        onClose={() => setOpened(null)}
        onEdit={(playbook) => {
          setOpened(null)
          setBuilding(playbook)
        }}
        onDeleted={() => {
          setOpened(null)
          void queryClient.invalidateQueries({ queryKey: catalogKey })
        }}
      />

      <DescribePlaybookDialog
        open={describing}
        onClose={() => setDescribing(false)}
        onBuild={() => {
          setDescribing(false)
          setBuilding("new")
        }}
      />

      <PlaybookBuilder
        key={building === "new" ? "new" : (building?.key ?? "closed")}
        open={building !== null}
        editing={building === "new" ? null : building}
        organisationId={organisationId}
        onClose={() => setBuilding(null)}
        onSaved={(saved) => {
          const editing = building !== "new"
          setBuilding(null)
          void queryClient.invalidateQueries({ queryKey: catalogKey })
          toast.add({
            title: editing ? "Playbook saved" : "Playbook created",
            description: editing ? "Ones already running keep their old steps." : "Give it to an agent to start practising.",
            type: "success",
          })
          // A new one opens, ready to give to an agent.
          if (!editing) setOpened(saved)
        }}
      />
    </div>
  )
}

/** A playbook in the gallery, as a row like the apps list: what it is, and Set up to start it. */
function GalleryRow({
  playbook,
  index,
  using,
  onOpen,
}: {
  playbook: PlaybookInfo
  index: number
  using: number
  onOpen: () => void
}) {
  const rise = useAnimation("rise", { index })
  const Icon = playbook.custom ? SparklesIcon : ICONS[playbook.category]
  const kind = playbook.custom
    ? "Yours"
    : playbook.venue
      ? `${VENUE_WORDS[playbook.venue]} · ${playbook.modes.length > 1 ? "inform, paper or live" : "tells you only"}`
      : playbook.trades
        ? "Practice first"
        : "Reads prices only"
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-(--g-r-xl) px-3 py-3 transition-colors hover:bg-(--g-well) sm:flex-nowrap"
      {...rise}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[30%] bg-primary/10 text-primary">
        <Icon className="size-4.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="t-label text-g-1">{playbook.name}</span>
        <span className="t-meta text-g-3 sm:truncate" title={plainSentence(playbook)}>
          {playbook.summary}
        </span>
      </div>
      <div className="ml-13 flex min-w-0 shrink-0 items-center gap-3 sm:ml-0">
        <span className="max-w-72 truncate t-meta text-g-3">
          {kind}
          {using > 0 && ` · ${using} running`}
        </span>
        <Button variant="secondary" onClick={onOpen}>
          <PlusIcon data-icon="inline-start" />
          Set up
        </Button>
      </div>
    </li>
  )
}

/** The sentence with its values (its defaults, unless given), as words. */
export function plainSentence(playbook: PlaybookInfo, values?: Values): string {
  return playbook.sentence.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const f = playbook.fields.find((x) => x.key === key)
    return f ? valueWords(f, values?.[key] ?? f.default) : key
  })
}

/** "the monthly budget" becomes "Monthly budget". */
function valueWords(f: PlaybookField, v: unknown): string {
  switch (f.kind) {
    case "usd":
      return `$${Number(v || 0).toLocaleString()}`
    case "percent":
      return `${Number(v || 0)}%`
    case "weekday":
      return WEEKDAYS[v as number]
    case "interval":
      return everyWords(v as number)
    case "tokens": {
      const list = v as string[]
      return list.length ? list.join(" and ") : "…"
    }
    case "market":
      return String(v || "…").toUpperCase()
    case "choice":
      return f.optionLabels?.[String(v)] ?? String(v)
    case "tags": {
      const tags = (v as string[]) ?? []
      if (!tags.length) return f.blank ?? "…"
      return tags.length < 2 ? tags[0] : `${tags.slice(0, -1).join(", ")} and ${tags[tags.length - 1]}`
    }
    case "choices": {
      const list = ((v as string[]) ?? []).map((o) => f.optionLabels?.[o] ?? o)
      if (list.length < 2) return list[0] ?? "…"
      return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`
    }
    case "text":
      return String(v ?? "").trim() || f.blank || "…"
    default:
      return String(v)
  }
}

/**
 * Running a playbook now, to test it or have a look: what it did goes in its
 * chat as usual, and is said in a toast too. Its timetable stays as it was.
 */
export function useRunPlaybookNow(organisationId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const cache = usePlaybooksCache(organisationId)
  return useMutation(
    trpc.playbooks.runNow.mutationOptions({
      onSuccess: (ran) => {
        cache.put(ran.playbook)
        void queryClient.invalidateQueries(trpc.conversations.get.queryFilter())
        toast.add({
          title: ran.failed ? "It couldn't run" : ran.reported ? `${ran.playbook.name} ran` : "Checked",
          description: ran.text,
          type: ran.failed ? "error" : "success",
        })
      },
      onError: (e) => toast.add({ title: "It couldn't run", description: errorInfo(e).message, type: "error" }),
    }),
  )
}

/** The playbook list's cache after a change. */
function usePlaybooksCache(organisationId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = trpc.playbooks.list.queryKey({ organisationId })
  return {
    put: (playbook: Playbook) =>
      queryClient.setQueryData(key, (old: Playbook[] | undefined) =>
        old?.some((p) => p.id === playbook.id)
          ? old.map((p) => (p.id === playbook.id ? playbook : p))
          : [playbook, ...(old ?? [])],
      ),
    refresh: () => queryClient.invalidateQueries({ queryKey: key }),
  }
}

/** A playbook an agent is running: its sentence, status, and what can be done with it (its reports are in its chat). */
function PlaybookRow({ playbook, organisationId }: { playbook: Playbook; organisationId: string }) {
  const trpc = useTRPC()
  const cache = usePlaybooksCache(organisationId)
  const [open, setOpen] = React.useState(false)
  const ids = { organisationId, id: playbook.id }
  const failed = (title: string) => (error: unknown) =>
    toast.add({ title, description: errorInfo(error).message, type: "error" })
  const pause = useMutation(
    trpc.playbooks.update.mutationOptions({ onSuccess: cache.put, onError: failed("Couldn't change it") }),
  )
  const remove = useMutation(
    trpc.playbooks.remove.mutationOptions({
      onSuccess: () => {
        void cache.refresh()
        toast.add({ title: "Playbook stopped", type: "success" })
      },
      onError: failed("Couldn't stop it"),
    }),
  )
  const runNow = useRunPlaybookNow(organisationId)
  const [editingAfter, setEditingAfter] = React.useState(false)
  const name = displayName(playbook.agent.name)

  return (
    <li className="border-border/60 not-last:border-b">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex w-full items-center gap-3 rounded-lg px-2 py-3">
          <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-3 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50">
            <AgentAvatar name={playbook.agent.name} avatar={playbook.agent.avatar} className="size-9" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-2">
                <span className="truncate t-label text-g-1">{playbook.name}</span>
                <StatusBadge status={playbook.status} />
                {playbook.venue && (
                  <span className="shrink-0 rounded-full bg-(--g-tag) px-2 py-0.5 t-caption text-g-3">
                    {MODES[playbook.mode].badge}
                  </span>
                )}
              </span>
              <span className="truncate t-meta text-g-3">
                {playbook.sentence} · {name}
              </span>
            </span>
            {playbook.status === "active" && playbook.nextRunAt && (
              <span className="hidden shrink-0 t-meta text-g-3 sm:block">Next {when(playbook.nextRunAt)}</span>
            )}
            <ChevronDownIcon
              className={cn("size-4 shrink-0 text-g-3 transition-transform motion-reduce:transition-none", open && "rotate-180")}
            />
          </CollapsibleTrigger>
          <Switch
            aria-label={playbook.status === "active" ? `Pause ${playbook.name}` : `Resume ${playbook.name}`}
            checked={playbook.status === "active"}
            disabled={pause.isPending}
            onCheckedChange={(on) => pause.mutate({ ...ids, paused: !on })}
          />
        </div>
        <CollapsibleContent className={PANEL}>
          <div className="flex flex-col gap-4 px-2 pb-4 pl-14">
            {playbook.status === "done" && (
              <p className="rounded-(--g-r-lg) bg-primary/10 px-3 py-2 t-side text-g-1">
                It went off and stopped. Resume it to watch from today&apos;s price.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={runNow.isPending} onClick={() => runNow.mutate(ids)}>
                {runNow.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                Run now
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setEditingAfter(true)}>
                <PencilIcon data-icon="inline-start" />
                Edit
              </Button>
              {playbook.conversationId && (
                <Button
                  size="sm"
                  variant="secondary"
                  nativeButton={false}
                  render={<Link href={`/agents/${playbook.agent.id}?c=${playbook.conversationId}`} />}
                >
                  <MessageSquareIcon data-icon="inline-start" />
                  Open chat
                </Button>
              )}
              <AlertDialog>
                <AlertDialogTrigger render={<Button size="sm" variant="ghost" disabled={remove.isPending} />}>
                  <Trash2Icon data-icon="inline-start" />
                  Stop for good
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Stop “{playbook.name}”?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {name} stops running it. Its chat stays, with what it reported.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => remove.mutate(ids)}>
                      Stop
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
      {editingAfter && (
        <EditPlaybookDialog
          open
          playbook={playbook}
          organisationId={organisationId}
          agentName={name}
          onClose={() => setEditingAfter(false)}
        />
      )}
    </li>
  )
}

export type Values = Record<string, string | number | string[]>

/** What a start dialog opens with: from an offer in the chat, or a trade card's "Automate". */
export interface StartPrefill {
  values?: Values
  mode?: PlaybookMode
  agentId?: string
  name?: string
}

const defaultsOf = (playbook: PlaybookInfo): Values =>
  Object.fromEntries(playbook.fields.map((f) => [f.key, f.default as string | number | string[]]))

/**
 * A playbook opened from the gallery (or from the chat, filled in): its
 * sentence to fill in, how it works, who runs it, and, for a trading one,
 * how it acts (tell me, paper or live).
 */
export function StartDialog({
  playbook,
  agents,
  organisationId,
  prefill,
  onClose,
  onStarted,
  onEdit,
  onDeleted,
}: {
  playbook: PlaybookInfo | null
  agents: Agent[]
  organisationId: string
  prefill?: StartPrefill
  onClose: () => void
  onStarted?: (playbook: Playbook) => void
  onEdit?: (playbook: PlaybookInfo) => void
  onDeleted?: () => void
}) {
  const trpc = useTRPC()
  const cache = usePlaybooksCache(organisationId)
  const removeOwn = useMutation(
    trpc.playbooks.removeCustom.mutationOptions({
      onSuccess: () => {
        toast.add({ title: "Playbook deleted", description: "Ones already running carry on.", type: "success" })
        onDeleted?.()
      },
      onError: (e) => setError(errorInfo(e).message),
    }),
  )
  const [values, setValues] = React.useState<Values>(() =>
    playbook ? { ...defaultsOf(playbook), ...prefill?.values } : {},
  )
  const [agentId, setAgentId] = React.useState(prefill?.agentId ?? agents[0]?.id ?? "")
  const [mode, setMode] = React.useState<PlaybookMode>(prefill?.mode ?? "practice")
  const [delivery, setDelivery] = React.useState(() => deliveryOf(null))
  const [error, setError] = React.useState<string | null>(null)
  const start = useMutation(
    trpc.playbooks.start.mutationOptions({
      onSuccess: (made) => {
        posthog.capture("playbook_started", {
          source: "start_dialog",
          template: made.template,
          mode: made.mode,
          is_custom: !!made.customId,
          agent_id: made.agent.id,
        })
        cache.put(made)
        const who = displayName(made.agent.name)
        toast.add({
          title: `${made.name} started`,
          description: made.venue
            ? `${who} ${made.mode === "inform" ? "tells you" : made.mode === "live" ? "trades live" : "trades on paper"} when it fires, in its chat.`
            : `${who} runs it in practice and reports in its chat.`,
          type: "success",
        })
        onStarted?.(made)
        onClose()
      },
      onError: (e) => setError(errorInfo(e).message),
    }),
  )
  if (!playbook) return <Dialog open={false} />
  const Icon = playbook.custom ? SparklesIcon : ICONS[playbook.category]
  const trading = (playbook.modes ?? []).length > 1
  const agentName = displayName(agents.find((a) => a.id === agentId)?.name ?? "the agent")
  const also = deliveryWords(delivery, agentName)
  const steps = [
    { label: "When", text: playbook.flow.when },
    { label: "Check", text: playbook.flow.check },
    { label: "Do", text: playbook.flow.act },
    { label: "Then", text: also ? `${playbook.flow.after}. ${also}.` : playbook.flow.after },
  ]

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    start.mutate({
      organisationId,
      agentId,
      template: playbook.key,
      ...(!playbook.custom && { settings: { ...values, timeZone: browserZone() } }),
      ...(trading && { mode }),
      ...(prefill?.name && { name: prefill.name }),
      steps: delivery,
    })
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[min(92dvh,860px)] overflow-y-auto sm:max-w-xl">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[30%] bg-primary/10 text-primary">
                <Icon className="size-5" />
              </span>
              <div className="flex flex-col">
                <DialogTitle>{playbook.name}</DialogTitle>
                <DialogDescription>{playbook.summary}</DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <p className="rounded-(--g-r-xl) bg-(--g-well) px-4 py-3 t-read text-g-1">{plainSentence(playbook, values)}</p>

          <section className="flex flex-col gap-1" aria-labelledby="playbook-settings">
            <h3 id="playbook-settings" className="t-caption text-g-3">
              Settings
            </h3>
            <SettingRows>
              {playbook.fields.map((field) => (
                <SettingRow key={field.key} label={fieldLabel(field)} htmlFor={`playbook-${field.key}`}>
                  <FieldControl
                    id={`playbook-${field.key}`}
                    field={field}
                    value={values[field.key]}
                    onChange={(v) => setValues((old) => ({ ...old, [field.key]: v }))}
                  />
                </SettingRow>
              ))}
              {trading && (
                <SettingRow label="How it acts" hint={MODES[mode].hint}>
                  <Segmented
                    label="How it acts"
                    value={mode}
                    options={playbook.modes.map((m) => ({ value: m, label: MODES[m].label, icon: MODES[m].icon }))}
                    onChange={setMode}
                  />
                </SettingRow>
              )}
              <SettingRow
                label="Who runs it"
                hint={playbook.trades && !trading ? "In practice: nothing is spent" : undefined}
                htmlFor="playbook-agent"
              >
                <SelectField
                  id="playbook-agent"
                  label="Who runs it"
                  value={agentId}
                  options={agents.map((a) => ({ value: a.id, label: `${displayName(a.name)} · ${a.role}` }))}
                  onChange={setAgentId}
                />
              </SettingRow>
            </SettingRows>
          </section>

          <section className="flex flex-col gap-1" aria-labelledby="playbook-how">
            <h3 id="playbook-how" className="t-caption text-g-3">
              How it works
            </h3>
            <StepTable
              rows={[
                ...steps,
                { label: "Limits", text: playbook.limits.join(" · ") },
                trading ? { label: "Mode", text: MODES[mode].hint } : { label: "Practice", text: playbook.practice },
              ]}
            />
          </section>

          <section className="flex flex-col gap-1" aria-labelledby="playbook-after">
            <h3 id="playbook-after" className="t-caption text-g-3">
              After each report
            </h3>
            <DeliveryFields
              organisationId={organisationId}
              agentName={agentName}
              value={delivery}
              onChange={setDelivery}
            />
          </section>

          {error && <FieldError>{error}</FieldError>}

          <DialogFooter>
            {playbook.custom && onEdit && (
              <div className="mr-auto flex gap-1">
                <Button type="button" variant="ghost" onClick={() => onEdit(playbook)}>
                  <PencilIcon data-icon="inline-start" />
                  Edit
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger render={<Button type="button" variant="ghost" disabled={removeOwn.isPending} />}>
                    <Trash2Icon data-icon="inline-start" />
                    Delete
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete “{playbook.name}”?</AlertDialogTitle>
                      <AlertDialogDescription>
                        It leaves your playbooks. Agents already running it carry on until you stop them.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep it</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        onClick={() => removeOwn.mutate({ organisationId, id: playbook.custom!.id })}
                      >
                        Delete
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            )}
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={start.isPending || !agentId}>
              {start.isPending ? <Spinner data-icon="inline-start" /> : <BookOpenIcon data-icon="inline-start" />}
              {trading ? MODES[mode].start : playbook.trades ? "Start practising" : "Start"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A playbook's report in the chat: its title, practice or live, and its figures. */
export function PlaybookReport({ data }: { data: PlaybookCard & { name: string; mode: string } }) {
  const mode = MODES[data.mode as PlaybookMode] ?? MODES.practice
  return (
    <div
      className={cn(
        "flex max-w-md flex-col gap-2 rounded-(--g-r-xl) border border-border bg-card p-3.5 shadow-xs",
        data.tone === "alert" && "border-amber-500/40",
      )}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 rounded-full",
            data.tone === "good" ? "bg-emerald-500" : data.tone === "alert" ? "bg-amber-500" : "bg-g-4",
          )}
        />
        <span className="min-w-0 flex-1 truncate t-label text-g-1">{data.title}</span>
        <span className="shrink-0 rounded-full bg-(--g-tag) px-2 py-0.5 t-caption text-g-3">
          {data.name} · {mode.badge}
        </span>
      </div>
      {data.lines.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {data.lines.map((line) => (
            <React.Fragment key={line.label}>
              <dt className="t-meta text-g-3">{line.label}</dt>
              <dd className="text-right t-meta text-g-1 tabular-nums">
                <PriceMoves text={line.value} />
              </dd>
            </React.Fragment>
          ))}
        </dl>
      )}
    </div>
  )
}
