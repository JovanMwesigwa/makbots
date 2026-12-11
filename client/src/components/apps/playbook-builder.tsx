"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import {
  BellIcon,
  ChartLineIcon,
  PlusIcon,
  RepeatIcon,
  ShoppingCartIcon,
  TagIcon,
  XIcon,
} from "lucide-react"

import {
  everyWords,
  IntervalField,
  NumberField,
  Segmented,
  SelectField,
  SettingRow,
  SettingRows,
  TimeField,
  ToggleChips,
} from "@/components/apps/playbook-controls"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { errorInfo } from "@/lib/api/errors"
import type { CustomPlaybookDefinition, Playbook, PlaybookInfo, PlaybookToken } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const TOKENS = (["ETH", "BTC", "SOL"] as const).map((t) => ({ value: t, label: t }))
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const DAY_CHIPS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: d, label: WEEKDAYS[d].slice(0, 3) }))
const REPEATS = [
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
  { value: "interval", label: "Every few minutes or hours" },
] as const
const MOVES = [
  { value: "below", label: "drops below" },
  { value: "above", label: "goes above" },
  { value: "falls", label: "falls by" },
  { value: "rises", label: "rises by" },
] as const
const DAYS_OF_MONTH = Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: ordinal(i + 1) }))

function ordinal(n: number) {
  const s = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"
  return `${n}${s}`
}

/** The builder's fields, as typed (numbers as text). */
interface Draft {
  name: string
  summary: string
  when: "schedule" | "price"
  repeat: (typeof REPEATS)[number]["value"]
  time: string
  days: number[]
  dayOfMonth: number
  everyMinutes: number
  watch: PlaybookToken
  move: (typeof MOVES)[number]["value"]
  value: string
  conditions: { token: PlaybookToken; op: "below" | "above"; usd: string }[]
  act: "buy" | "sell" | "alert"
  actToken: PlaybookToken
  amountUsd: string
  percent: string
  note: string
  after: "keep" | "stop"
  budget: string
}

const BLANK: Draft = {
  name: "",
  summary: "",
  when: "schedule",
  repeat: "weekly",
  time: "09:00",
  days: [1],
  dayOfMonth: 1,
  everyMinutes: 240,
  watch: "ETH",
  move: "below",
  value: "",
  conditions: [],
  act: "buy",
  actToken: "ETH",
  amountUsd: "25",
  percent: "50",
  note: "",
  after: "keep",
  budget: "100",
}

/** A running playbook of the user's own, as the builder reads it: its settings are its definition. */
function runningInfo(p: Playbook): PlaybookInfo {
  return {
    name: p.name,
    summary: "",
    sentence: "",
    custom: { id: p.customId ?? "", definition: p.settings as unknown as CustomPlaybookDefinition },
  } as unknown as PlaybookInfo
}

function draftOf(info: PlaybookInfo | null): Draft {
  const d = info?.custom?.definition
  if (!info || !d) return BLANK
  const t = d.trigger
  const a = d.action
  return {
    ...BLANK,
    name: info.name,
    summary: info.summary === info.sentence ? "" : info.summary,
    when: t.kind,
    ...(t.kind === "schedule"
      ? {
          repeat: t.repeat,
          time: t.time ?? BLANK.time,
          days: t.days ?? BLANK.days,
          dayOfMonth: t.dayOfMonth ?? 1,
          everyMinutes: t.everyMinutes ?? BLANK.everyMinutes,
        }
      : { watch: t.token, move: t.move, value: String(t.value) }),
    conditions: d.conditions.map((c) => ({ ...c, usd: String(c.usd) })),
    act: a.kind,
    ...(a.kind === "buy" && { actToken: a.token, amountUsd: String(a.amountUsd) }),
    ...(a.kind === "sell" && { actToken: a.token, percent: String(a.percent) }),
    ...(a.kind === "alert" && { note: a.note ?? "" }),
    after: d.after,
    budget: d.monthlyBudgetUsd === null ? "" : String(d.monthlyBudgetUsd),
  }
}

const num = (s: string) => (s.trim() === "" ? 0 : Number(s))

function definitionOf(d: Draft, timeZone: string): CustomPlaybookDefinition {
  return {
    trigger:
      d.when === "price"
        ? { kind: "price", token: d.watch, move: d.move, value: num(d.value) }
        : {
            kind: "schedule",
            repeat: d.repeat,
            ...(d.repeat === "interval" ? { everyMinutes: d.everyMinutes } : { time: d.time }),
            ...(d.repeat === "weekly" && { days: d.days }),
            ...(d.repeat === "monthly" && { dayOfMonth: d.dayOfMonth }),
          },
    conditions: d.conditions.map((c) => ({ token: c.token, op: c.op, usd: num(c.usd) })),
    action:
      d.act === "buy"
        ? { kind: "buy", token: d.actToken, amountUsd: num(d.amountUsd) }
        : d.act === "sell"
          ? { kind: "sell", token: d.actToken, percent: num(d.percent) }
          : { kind: "alert", ...(d.note.trim() && { note: d.note.trim() }) },
    monthlyBudgetUsd: d.act === "buy" && d.budget.trim() !== "" ? num(d.budget) : null,
    after: d.after,
    timeZone,
  }
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`

/** The playbook as one sentence, as it's being built (the backend words it the same way). */
function sentenceOf(d: Draft): string {
  const days =
    d.days.length === 7
      ? "Every day"
      : [...d.days].sort().join() === "1,2,3,4,5"
        ? "Every weekday"
        : `Every ${[...d.days]
            .sort((a, b) => a - b)
            .map((x) => WEEKDAYS[x])
            .join(", ")
            .replace(/, ([^,]*)$/, " and $1") || "…"}`
  const when =
    d.when === "price"
      ? `When ${d.watch} ${MOVES.find((m) => m.value === d.move)!.label} ${
          d.move === "below" || d.move === "above" ? usd(num(d.value)) : `${num(d.value)}%`
        }`
      : d.repeat === "daily"
        ? `Every day at ${d.time}`
        : d.repeat === "weekly"
          ? `${days} at ${d.time}`
          : d.repeat === "monthly"
            ? `On the ${ordinal(d.dayOfMonth)} of every month at ${d.time}`
            : `Every ${everyWords(d.everyMinutes)}`
  const only = d.conditions.length
    ? `, if ${d.conditions.map((c) => `${c.token} is ${c.op} ${usd(num(c.usd))}`).join(" and ")}`
    : ""
  const act =
    d.act === "buy"
      ? `buy ${usd(num(d.amountUsd))} of ${d.actToken}`
      : d.act === "sell"
        ? num(d.percent) === 100
          ? `sell all my ${d.actToken}`
          : `sell ${num(d.percent)}% of my ${d.actToken}`
        : d.note.trim()
          ? `tell me: “${d.note.trim()}”`
          : "tell me"
  const tail = [
    d.act === "buy" && d.budget.trim() && `Up to ${usd(num(d.budget))} a month.`,
    d.after === "stop" && "Then stop.",
  ]
    .filter(Boolean)
    .join(" ")
  const body = `${when}${only}, ${act}`
  return `${body}${/[.!?]”$/.test(body) ? "" : "."}${tail ? ` ${tail}` : ""}`
}

/**
 * Building a playbook of your own, or changing one: four blocks, each a
 * line to fill in (when, only if, do, then), and the sentence they make.
 */
export function PlaybookBuilder({
  open,
  editing: saved,
  running,
  organisationId,
  onClose,
  onSaved,
  onSavedRunning,
}: {
  open: boolean
  editing: PlaybookInfo | null
  /** A running playbook of the user's own: what it does is changed for it alone. */
  running?: Playbook | null
  organisationId: string
  onClose: () => void
  onSaved?: (saved: PlaybookInfo) => void
  onSavedRunning?: (saved: Playbook) => void
}) {
  const trpc = useTRPC()
  const editing = running ? runningInfo(running) : saved
  const [draft, setDraft] = React.useState(() => draftOf(editing))
  const [error, setError] = React.useState<string | null>(null)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const timeZone = editing?.custom?.definition.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const onError = (e: unknown) => setError(errorInfo(e).message)
  const options = { onSuccess: (info: PlaybookInfo) => onSaved?.(info), onError }
  const create = useMutation(trpc.playbooks.createCustom.mutationOptions(options))
  const update = useMutation(trpc.playbooks.updateCustom.mutationOptions(options))
  const change = useMutation(
    trpc.playbooks.update.mutationOptions({ onSuccess: (p) => onSavedRunning?.(p), onError }),
  )
  const pending = create.isPending || update.isPending || change.isPending

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!draft.name.trim()) return setError("Give it a name.")
    const body = { name: draft.name.trim(), summary: draft.summary.trim(), definition: definitionOf(draft, timeZone) }
    if (running)
      change.mutate({
        organisationId,
        id: running.id,
        definition: { ...body.definition },
        ...(body.name !== running.name && { name: body.name }),
      })
    else if (editing?.custom) update.mutate({ organisationId, id: editing.custom.id, ...body })
    else create.mutate({ organisationId, ...body })
  }

  const conditionAt = (i: number, patch: Partial<Draft["conditions"][number]>) =>
    set({ conditions: draft.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) })

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[min(92dvh,860px)] flex-col gap-0 p-0 sm:max-w-2xl">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader className="gap-1 border-b border-border/60 px-6 pt-6 pb-4">
            <DialogTitle>{running ? "Change what it does" : editing ? "Edit playbook" : "Create a playbook"}</DialogTitle>
            <DialogDescription>
              {running
                ? "For this running playbook, from its next run. The one saved in your playbooks stays as it is."
                : "Build it from blocks. It runs in practice first, and you can give it to any agent."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-6 py-5">
            <div className={cn("grid gap-3", !running && "sm:grid-cols-[1fr_1.4fr]")}>
              <label className="flex flex-col gap-1.5">
                <span className="t-label text-g-1">Name</span>
                <Input
                  required
                  maxLength={80}
                  placeholder="Buy the dip"
                  value={draft.name}
                  onChange={(e) => set({ name: e.target.value })}
                />
              </label>
{!running && (
              <label className="flex flex-col gap-1.5">
                <span className="t-label text-g-1">
                  Description <span className="t-meta text-g-4">optional</span>
                </span>
                <Input
                  maxLength={200}
                  placeholder="What it's for, in a few words"
                  value={draft.summary}
                  onChange={(e) => set({ summary: e.target.value })}
                />
              </label>
)}
            </div>

            <Step
              step={1}
              title="When"
              control={
                <Segmented
                  label="When it runs"
                  value={draft.when}
                  onChange={(when) => set({ when })}
                  options={[
                    { value: "schedule", label: "On a schedule", icon: <RepeatIcon /> },
                    { value: "price", label: "When a price moves", icon: <ChartLineIcon /> },
                  ]}
                />
              }
            >
              {draft.when === "schedule" ? (
                <SettingRows>
                  <SettingRow label="How often" htmlFor="pb-repeat">
                    <SelectField id="pb-repeat" label="How often" value={draft.repeat} options={REPEATS} onChange={(repeat) => set({ repeat })} />
                  </SettingRow>
                  {draft.repeat === "weekly" && (
                    <SettingRow label="Days">
                      <ToggleChips label="Days" value={draft.days} options={DAY_CHIPS} onChange={(days) => set({ days })} />
                    </SettingRow>
                  )}
                  {draft.repeat === "monthly" && (
                    <SettingRow label="Day of the month" htmlFor="pb-day">
                      <SelectField
                        id="pb-day"
                        label="Day of the month"
                        value={draft.dayOfMonth}
                        options={DAYS_OF_MONTH}
                        onChange={(dayOfMonth) => set({ dayOfMonth })}
                      />
                    </SettingRow>
                  )}
                  {draft.repeat === "interval" ? (
                    <SettingRow label="Every" htmlFor="pb-every">
                      <IntervalField
                        id="pb-every"
                        label="Every"
                        value={draft.everyMinutes}
                        onChange={(everyMinutes) => set({ everyMinutes })}
                      />
                    </SettingRow>
                  ) : (
                    <SettingRow label="Time" hint="In your time zone" htmlFor="pb-time">
                      <TimeField id="pb-time" label="Time" value={draft.time} onChange={(time) => set({ time })} />
                    </SettingRow>
                  )}
                </SettingRows>
              ) : (
                <SettingRows>
                  <SettingRow label="Token" hint="Checked every 15 minutes" htmlFor="pb-watch">
                    <SelectField id="pb-watch" label="Token to watch" value={draft.watch} options={TOKENS} onChange={(watch) => set({ watch })} />
                  </SettingRow>
                  <SettingRow label="When it" htmlFor="pb-move">
                    <SelectField id="pb-move" label="Move" value={draft.move} options={MOVES} onChange={(move) => set({ move })} />
                  </SettingRow>
                  {draft.move === "below" || draft.move === "above" ? (
                    <SettingRow label="Price" htmlFor="pb-value">
                      <NumberField id="pb-value" label="Price" prefix="$" value={draft.value} onChange={(value) => set({ value })} />
                    </SettingRow>
                  ) : (
                    <SettingRow label="By" hint="From its price when it starts" htmlFor="pb-value">
                      <NumberField id="pb-value" label="Percent" suffix="%" value={draft.value} onChange={(value) => set({ value })} />
                    </SettingRow>
                  )}
                </SettingRows>
              )}
            </Step>

            <Step
              step={2}
              title="Only if"
              optional
              control={
                draft.conditions.length < 3 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => set({ conditions: [...draft.conditions, { token: "ETH", op: "below", usd: "" }] })}
                  >
                    <PlusIcon data-icon="inline-start" />
                    Add condition
                  </Button>
                )
              }
            >
              {draft.conditions.length === 0 ? (
                <p className="py-2 t-side text-g-3">No conditions: it acts every time.</p>
              ) : (
                draft.conditions.map((c, i) => (
                  <div key={i} className="flex flex-col">
                    <div className="flex items-center justify-between pt-2">
                      <span className="t-meta text-g-3">Condition {i + 1}</span>
                      <button
                        type="button"
                        onClick={() => set({ conditions: draft.conditions.filter((_, j) => j !== i) })}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 t-meta text-g-3 outline-none hover:bg-(--g-hover) hover:text-g-1 focus-visible:ring-2 focus-visible:ring-primary/50"
                      >
                        <XIcon className="size-3" />
                        Remove
                      </button>
                    </div>
                    <SettingRows>
                      <SettingRow label="Token" htmlFor={`pb-c${i}-token`}>
                        <SelectField
                          id={`pb-c${i}-token`}
                          label="Token"
                          value={c.token}
                          options={TOKENS}
                          onChange={(token) => conditionAt(i, { token })}
                        />
                      </SettingRow>
                      <SettingRow label="Is" htmlFor={`pb-c${i}-op`}>
                        <SelectField
                          id={`pb-c${i}-op`}
                          label="Above or below"
                          value={c.op}
                          options={[
                            { value: "below", label: "Below" },
                            { value: "above", label: "Above" },
                          ]}
                          onChange={(op) => conditionAt(i, { op })}
                        />
                      </SettingRow>
                      <SettingRow label="Price" htmlFor={`pb-c${i}-usd`}>
                        <NumberField
                          id={`pb-c${i}-usd`}
                          label="Price"
                          prefix="$"
                          value={c.usd}
                          onChange={(usd) => conditionAt(i, { usd })}
                        />
                      </SettingRow>
                    </SettingRows>
                  </div>
                ))
              )}
            </Step>

            <Step
              step={3}
              title="Do"
              control={
                <Segmented
                  label="What it does"
                  value={draft.act}
                  onChange={(act) => set({ act })}
                  options={[
                    { value: "buy", label: "Buy", icon: <ShoppingCartIcon /> },
                    { value: "sell", label: "Sell", icon: <TagIcon /> },
                    { value: "alert", label: "Tell me", icon: <BellIcon /> },
                  ]}
                />
              }
            >
              <SettingRows>
                {draft.act === "buy" && (
                  <SettingRow label="Amount" htmlFor="pb-amount">
                    <NumberField id="pb-amount" label="Amount" prefix="$" value={draft.amountUsd} onChange={(amountUsd) => set({ amountUsd })} />
                  </SettingRow>
                )}
                {draft.act === "sell" && (
                  <SettingRow label="How much" hint="Of what you hold" htmlFor="pb-percent">
                    <NumberField id="pb-percent" label="How much" suffix="%" value={draft.percent} onChange={(percent) => set({ percent })} />
                  </SettingRow>
                )}
                {draft.act !== "alert" && (
                  <SettingRow label="Token" htmlFor="pb-token">
                    <SelectField id="pb-token" label="Token" value={draft.actToken} options={TOKENS} onChange={(actToken) => set({ actToken })} />
                  </SettingRow>
                )}
                {draft.act === "alert" && (
                  <div className="flex flex-col gap-2 py-3">
                    <label htmlFor="pb-note" className="t-label text-g-1">
                      Note <span className="t-meta text-g-4">optional</span>
                    </label>
                    <Textarea
                      id="pb-note"
                      rows={2}
                      maxLength={280}
                      placeholder="e.g. Time to rebalance."
                      value={draft.note}
                      onChange={(e) => set({ note: e.target.value })}
                    />
                  </div>
                )}
              </SettingRows>
            </Step>

            <Step step={4} title="Then">
              <SettingRows>
                <SettingRow label="After it acts" htmlFor="pb-after">
                  <SelectField
                    id="pb-after"
                    label="After it acts"
                    value={draft.after}
                    options={[
                      { value: "keep", label: "Keep going" },
                      { value: "stop", label: "Stop after the first time" },
                    ]}
                    onChange={(after) => set({ after })}
                  />
                </SettingRow>
                {draft.act === "buy" && (
                  <SettingRow
                    label="Monthly budget"
                    hint={draft.after === "stop" ? "Optional when it buys once" : "The most it spends in a month"}
                    htmlFor="pb-budget"
                  >
                    <NumberField id="pb-budget" label="Monthly budget" prefix="$" value={draft.budget} onChange={(budget) => set({ budget })} />
                  </SettingRow>
                )}
              </SettingRows>
            </Step>

            <figure className="flex flex-col gap-1.5 rounded-(--g-r-xl) border border-border bg-(--g-well) px-4 py-3.5">
              <figcaption className="t-caption text-g-3">It reads</figcaption>
              <blockquote className="t-read text-g-1">{sentenceOf(draft)}</blockquote>
            </figure>
          </div>

          <DialogFooter className="border-t border-border/60 px-6 py-4">
            {error && <FieldError className="mr-auto self-center">{error}</FieldError>}
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              {editing || running ? "Save" : "Create playbook"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** One step of the playbook: its number and name, a control beside them, and its settings below. */
function Step({
  step,
  title,
  optional,
  control,
  children,
}: {
  step: number
  title: string
  optional?: boolean
  control?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border pb-2.5">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 t-caption text-primary tabular-nums">
          {step}
        </span>
        <h3 className="flex-1 t-heading text-g-1">
          {title}
          {optional && <span className="ml-1.5 t-meta text-g-4">optional</span>}
        </h3>
        {control}
      </div>
      {children}
    </section>
  )
}
