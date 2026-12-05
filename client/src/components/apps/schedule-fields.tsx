"use client"

import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { ScheduleRepeat } from "@/lib/api/types"

/**
 * When a schedule runs, as a form edits it: the Schedules app's dialog and
 * the card an agent proposes one with in the chat (schedule_create) share
 * these fields, and what they say in words and when they'd run next.
 */

export const REPEATS: { value: ScheduleRepeat; label: string }[] = [
  { value: "once", label: "Once" },
  { value: "interval", label: "Every…" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "On chosen days" },
  { value: "monthly", label: "Every month" },
]

/** An interval's units, in minutes; up to 7 days in all. */
const UNITS = [
  { value: 1, label: "Minutes", max: 7 * 24 * 60 },
  { value: 60, label: "Hours", max: 7 * 24 },
  { value: 1440, label: "Days", max: 7 },
]
const MAX_MINUTES = 7 * 24 * 60

/** Monday first, as people read a week; the API's 0 is Sunday. */
const WEEK = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
]

/** The timing fields, as typed. */
export interface TimingDraft {
  repeat: ScheduleRepeat
  /** once: "2026-12-07" and time. */
  date: string
  /** "08:00". */
  time: string
  /** weekly: 0 (Sunday) to 6. */
  days: number[]
  dayOfMonth: number
  /** interval: how many of `unit` (minutes in one). */
  every: number
  unit: number
}

/** A timing as the API has it (a schedule, or one an agent proposed). */
export interface Timing {
  repeat: ScheduleRepeat | string
  runAt?: string | null
  time?: string | null
  days?: number[] | null
  dayOfMonth?: number | null
  everyMinutes?: number | null
}

const pad = (n: number) => String(n).padStart(2, "0")
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/** An interval in the biggest whole unit: 120 minutes is 2 hours. */
function unitOf(minutes: number): { every: number; unit: number } {
  const unit = [1440, 60, 1].find((u) => minutes % u === 0) ?? 1
  return { every: minutes / unit, unit }
}

/** The fields for a timing; a new one runs on weekdays at 08:00. */
export function timingDraftOf(t?: Timing | null): TimingDraft {
  // An interval's runAt is where it counts from, not a time to show.
  const runAt = t?.repeat === "once" && t.runAt ? new Date(t.runAt) : null
  const tomorrow = new Date(Date.now() + 86_400_000)
  return {
    repeat: (REPEATS.some((r) => r.value === t?.repeat) ? t!.repeat : "weekdays") as ScheduleRepeat,
    date: localDate(runAt ?? tomorrow),
    time: t?.time ?? (runAt ? localTime(runAt) : "08:00"),
    days: t?.days?.length ? t.days : [1],
    dayOfMonth: t?.dayOfMonth ?? 1,
    ...(t?.everyMinutes ? unitOf(t.everyMinutes) : { every: 30, unit: 1 }),
  }
}

/** A timing to send: only the fields its kind of repeat uses. */
export interface TimingInput {
  repeat: ScheduleRepeat
  runAt?: string
  time?: string
  days?: number[]
  dayOfMonth?: number
  everyMinutes?: number
}

/** The API's timing fields, or what's wrong. */
export function timingOf(d: TimingDraft): { timing: TimingInput } | { error: string } {
  const everyMinutes = d.every * d.unit
  if (d.repeat === "weekly" && d.days.length === 0) return { error: "Pick the days it runs." }
  if (d.repeat === "interval" && !(Number.isInteger(d.every) && everyMinutes >= 1 && everyMinutes <= MAX_MINUTES))
    return { error: "Pick an interval from 1 minute to 7 days." }
  if (d.repeat === "once" && !(new Date(`${d.date}T${d.time}`).getTime() > Date.now()))
    return { error: "Pick a time in the future." }
  return {
    timing: {
      repeat: d.repeat,
      ...(d.repeat === "once" && { runAt: new Date(`${d.date}T${d.time}`).toISOString() }),
      ...(d.repeat === "interval" && { everyMinutes }),
      ...(d.repeat !== "once" && d.repeat !== "interval" && { time: d.time }),
      ...(d.repeat === "weekly" && { days: d.days }),
      ...(d.repeat === "monthly" && { dayOfMonth: d.dayOfMonth }),
    },
  }
}

const ORDINAL = (n: number) => {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`
}

/** "Weekdays at 08:00", "Every 30 minutes": as the API says it. */
export function summaryOf(d: TimingDraft): string {
  const at = ` at ${d.time}`
  switch (d.repeat) {
    case "once": {
      const when = new Date(`${d.date}T${d.time}`)
      if (Number.isNaN(when.getTime())) return "Once"
      return `Once, ${when.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}${at}`
    }
    case "interval": {
      const unit = d.unit === 1440 ? "day" : d.unit === 60 ? "hour" : "minute"
      return d.every === 1 ? `Every ${unit}` : `Every ${d.every} ${unit}s`
    }
    case "daily":
      return `Every day${at}`
    case "weekdays":
      return `Weekdays${at}`
    case "weekly": {
      const names = WEEK.filter((w) => d.days.includes(w.day)).map((w) => w.label)
      const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "")
      return `Every ${list}${at}`
    }
    case "monthly":
      return `Monthly on the ${ORDINAL(d.dayOfMonth)}${at}`
  }
}

/**
 * When it would run next, here (the browser's time zone, which is the
 * user's): the first `count` times after now. An interval counts from now,
 * as it will once it's created.
 */
export function upcomingOf(d: TimingDraft, count = 3): Date[] {
  const now = new Date()
  if (d.repeat === "once") {
    const at = new Date(`${d.date}T${d.time}`)
    return at > now ? [at] : []
  }
  if (d.repeat === "interval") {
    const every = d.every * d.unit * 60_000
    if (!(every > 0)) return []
    return Array.from({ length: count }, (_, i) => new Date(now.getTime() + (i + 1) * every))
  }
  const [hour, minute] = d.time.split(":").map(Number)
  if (Number.isNaN(hour) || Number.isNaN(minute)) return []
  const runs: Date[] = []
  const day = new Date(now)
  for (let i = 0; i < 400 && runs.length < count; i++) {
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + i, hour, minute)
    const weekday = at.getDay()
    const on =
      d.repeat === "daily" ||
      (d.repeat === "weekdays" && weekday >= 1 && weekday <= 5) ||
      (d.repeat === "weekly" && d.days.includes(weekday)) ||
      (d.repeat === "monthly" && at.getDate() === d.dayOfMonth)
    if (on && at > now) runs.push(at)
  }
  return runs
}

/** Repeat, and what that kind of repeat needs: the interval, date, day, days and time. */
export function TimingFields({
  draft,
  onChange,
  id,
}: {
  draft: TimingDraft
  onChange: (patch: Partial<TimingDraft>) => void
  /** Prefixes the fields' ids, so two forms on a page don't clash. */
  id: string
}) {
  const time = <TimeField id={`${id}-time`} value={draft.time} onChange={(time) => onChange({ time })} />
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-repeat`}>Repeat</FieldLabel>
          <NativeSelect
            id={`${id}-repeat`}
            className="w-full"
            value={draft.repeat}
            onChange={(e) => onChange({ repeat: e.target.value as ScheduleRepeat })}
          >
            {REPEATS.map((r) => (
              <NativeSelectOption key={r.value} value={r.value}>
                {r.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        {draft.repeat === "interval" ? (
          <Field>
            <FieldLabel htmlFor={`${id}-every`}>Every</FieldLabel>
            <div className="flex gap-2">
              <Input
                id={`${id}-every`}
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={UNITS.find((u) => u.value === draft.unit)?.max}
                step={1}
                className="w-20 tabular-nums"
                value={Number.isNaN(draft.every) ? "" : draft.every}
                onChange={(e) => onChange({ every: e.target.valueAsNumber })}
              />
              <NativeSelect
                aria-label="Unit"
                className="min-w-0 flex-1"
                value={draft.unit}
                onChange={(e) => onChange({ unit: Number(e.target.value) })}
              >
                {UNITS.map((u) => (
                  <NativeSelectOption key={u.value} value={u.value}>
                    {u.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </Field>
        ) : draft.repeat === "once" ? (
          <Field>
            <FieldLabel htmlFor={`${id}-date`}>Date</FieldLabel>
            <Input
              id={`${id}-date`}
              type="date"
              required
              min={localDate(new Date())}
              value={draft.date}
              onChange={(e) => onChange({ date: e.target.value })}
            />
          </Field>
        ) : draft.repeat === "monthly" ? (
          <Field>
            <FieldLabel htmlFor={`${id}-day`}>Day of the month</FieldLabel>
            <NativeSelect
              id={`${id}-day`}
              className="w-full"
              value={draft.dayOfMonth}
              onChange={(e) => onChange({ dayOfMonth: Number(e.target.value) })}
            >
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <NativeSelectOption key={d} value={d}>
                  {d}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        ) : (
          time
        )}
        {(draft.repeat === "once" || draft.repeat === "monthly") && time}
      </div>

      {draft.repeat === "weekly" && (
        <Field>
          <FieldLabel>On</FieldLabel>
          <ToggleGroup
            multiple
            variant="outline"
            spacing={1}
            className="flex-wrap"
            value={draft.days.map(String)}
            onValueChange={(value: string[]) => onChange({ days: value.map(Number) })}
          >
            {WEEK.map((d) => (
              <ToggleGroupItem key={d.day} value={String(d.day)} aria-label={d.label} className="min-w-11">
                {d.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      )}
    </>
  )
}

function TimeField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>Time</FieldLabel>
      <Input id={id} type="time" required value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  )
}
