"use client"

/**
 * Ported from Kokonut UI's AI Schedule (MIT, https://kokonutui.com): no
 * motion (the app's presets and CSS), the app's tokens, no outside avatar
 * images, lanes only for calendars that can be seen, a way to turn it down,
 * and no demo: it's always driven by real times.
 *
 * Times an agent offers for an event, to pick one: each day's calendars
 * (yours, and the guest's where visible) open under the time picked, so you
 * see why it's free. Booking calls `onBook`; `status` follows what became
 * of it.
 *
 *   <AISchedule
 *     title="Roadmap sync" duration="30 min" timezone="CET"
 *     guest={{ name: "Priya Shah", initials: "PS" }}
 *     slots={[{ id: "1", weekday: "Tue", month: "Nov", day: 11, time: "10:00 – 10:30",
 *               at: [10, 10.5], you: [[8.5, 9.5]], them: [[9, 10]], note: "Before her 11:00" }]}
 *     status="pick"
 *     onBook={(slot) => approve(slot.id)}
 *     onDecline={() => deny()}
 *   />
 */

import * as React from "react"
import { GlobeIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

/** A span of hours in the day, e.g. [9.5, 11] for 9:30 to 11:00. */
export type Span = [number, number]

export interface ScheduleSlot {
  id: string
  weekday: string
  month: string
  day: number
  /** As shown, e.g. "10:00 – 10:30". */
  time: string
  /** The slot itself, in hours. */
  at: Span
  /** Your busy blocks that day; null when they can't be shown. */
  you: Span[] | null
  /** The guest's busy blocks that day; null when they can't be shown. */
  them: Span[] | null
  note?: string
}

export interface SchedulePerson {
  name: string
  initials: string
}

/**
 * Where it is, from your app: times to `pick` from, `booking` the one
 * picked, `booked`, `failed` (`error` says why), or `declined` (turned
 * down, or never answered: `error` says which).
 */
export type ScheduleStatus = "pick" | "booking" | "booked" | "failed" | "declined"

export interface AIScheduleProps {
  /** The event's name. */
  title: string
  /** e.g. "30 min". */
  duration?: string
  /** The zone the times are shown in, e.g. "CET". */
  timezone?: string
  /** Who it's with (the first guest); none for an event of your own. */
  guest?: SchedulePerson
  slots: ScheduleSlot[]
  status: ScheduleStatus
  /** The slot booked (or being booked), once one is. */
  chosen?: string
  error?: string
  /** Books the slot. Throw and the times come back with the error's message. */
  onBook: (slot: ScheduleSlot) => Promise<void>
  /** "None of these": shown only when you pass it. */
  onDecline?: () => void
  className?: string
}

/** The day strip runs from 8:00 to 18:00, wider when a time falls outside. */
const DAY_START = 8
const DAY_END = 18

const reasonOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "Couldn't book it. Try again."

export function AISchedule({
  title,
  duration,
  timezone,
  guest,
  slots,
  status,
  chosen,
  error,
  onBook,
  onDecline,
  className,
}: AIScheduleProps) {
  const name = React.useId()
  const fade = useAnimation("fade")
  const [selected, setSelected] = React.useState(chosen ?? slots[0]?.id)
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState<string>()
  const slot = slots.find((s) => s.id === (chosen ?? selected)) ?? slots[0]
  const first = guest?.name.split(" ")[0]
  const picking = status === "pick" && !busy
  const booked = status === "booked"
  const visible = status === "pick" ? slots : slot ? [slot] : []
  const lanes = slots.some((s) => s.you || s.them)

  const book = async () => {
    if (!slot) return
    setBusy(true)
    setFailure(undefined)
    try {
      await onBook(slot)
    } catch (e) {
      setFailure(reasonOf(e))
    } finally {
      setBusy(false)
    }
  }

  const select = (id: string) => {
    setSelected(id)
    setFailure(undefined)
  }

  if (!slot) return null

  return (
    <div data-state={status} className={cn("flex w-full max-w-md flex-col", className)}>
      <div className="rounded-(--g-r-xl) bg-foreground/[0.04] p-1 ring-1 ring-border/50">
        <div className="flex h-8 items-center justify-between gap-3 px-3 text-[12px] text-g-3">
          <span className="truncate">
            {duration && <span className="font-medium text-g-2">{duration}</span>}
            {duration && " "}
            {guest ? `with ${guest.name}` : title}
          </span>
          {timezone && (
            <span className="flex shrink-0 items-center gap-1">
              <GlobeIcon aria-hidden="true" className="size-3" />
              Your time · {timezone}
            </span>
          )}
        </div>

        <fieldset
          disabled={!picking}
          className="min-w-0 rounded-[calc(var(--g-r-xl)-4px)] bg-background p-1 shadow-xs ring-1 ring-border/70"
        >
          <legend className="sr-only">Pick a time</legend>
          {visible.map((s) => (
            <SlotRow
              key={s.id}
              slot={s}
              name={name}
              title={title}
              guest={first}
              checked={s.id === slot.id}
              settled={status !== "pick"}
              onSelect={() => select(s.id)}
            />
          ))}
        </fieldset>

        <div className="flex min-h-12 items-center gap-3 py-1.5 pr-1.5 pl-3">
          {booked ? (
            <span key="booked" {...fade} className="flex min-w-0 flex-1 items-center gap-2.5 text-[12.5px] text-g-2">
              {guest && (
                <span className="flex gap-0.5">
                  <Avatar initials="You" tone="you" />
                  <Avatar initials={guest.initials} name={guest.name} tone="them" />
                </span>
              )}
              <span className="truncate">{first ? `Invite sent to ${first}` : "Added to your calendar"}</span>
              <DrawnCheck />
            </span>
          ) : status === "failed" || status === "declined" || failure ? (
            <span
              key="error"
              {...fade}
              role={failure || status === "failed" ? "alert" : undefined}
              title={failure ?? error}
              className={cn("min-w-0 flex-1 truncate text-[12px]", status === "declined" && !failure ? "text-g-3" : "text-destructive")}
            >
              {failure ?? error ?? (status === "declined" ? "Not booked." : "Couldn't book it.")}
            </span>
          ) : (
            <span key="legend" {...fade} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-g-3">
              {lanes && (
                <>
                  <Key className="bg-g-4/50" label="Busy" />
                  <Key className="bg-primary" label={slot.them ? "Free for both" : "Free"} />
                </>
              )}
              {onDecline && status === "pick" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onDecline}
                  className="rounded-full px-1.5 py-0.5 text-g-3 outline-hidden transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-0"
                >
                  None of these
                </button>
              )}
            </span>
          )}
          {(status === "pick" || status === "booking") && (
            <BookButton busy={busy || status === "booking"} label={`Book ${slot.weekday}`} onClick={book} />
          )}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {busy || status === "booking" ? "Booking" : ""}
        {booked ? (first ? `Booked, invite sent to ${first}` : "Booked") : ""}
      </p>
    </div>
  )
}

function SlotRow({
  slot,
  name,
  checked,
  settled,
  title,
  guest,
  onSelect,
}: {
  slot: ScheduleSlot
  name: string
  checked: boolean
  /** Booked, or past picking: shown as the event. */
  settled: boolean
  title: string
  guest?: string
  onSelect: () => void
}) {
  const fade = useAnimation("fade")
  const open = checked && !settled && !!(slot.you || slot.them)
  return (
    <label
      className={cn(
        "relative block rounded-[calc(var(--g-r-xl)-8px)] p-2.5 transition-colors duration-150 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/50",
        settled ? "cursor-default" : "cursor-pointer",
        !settled && checked && "bg-foreground/[0.05]",
        !(settled || checked) && "hover:bg-foreground/[0.03]",
      )}
    >
      <span className="flex items-center gap-3">
        <input type="radio" name={name} value={slot.id} checked={checked} onChange={onSelect} className="sr-only" />
        <DateBadge month={slot.month} day={slot.day} active={checked} />

        <span className="min-w-0 flex-1">
          <span key={settled ? "title" : "time"} {...fade} className="block truncate text-[13.5px] font-medium text-g-1">
            {settled ? title : `${slot.weekday} · ${slot.time}`}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-g-3">
            {settled ? `${slot.weekday} · ${slot.time}` : (slot.note ?? (slot.them ? "Open for both" : "Open"))}
          </span>
        </span>

        {!settled && (
          <span
            aria-hidden="true"
            className={cn(
              "flex size-4 shrink-0 items-center justify-center rounded-full ring-1 transition-colors duration-150",
              checked ? "bg-primary ring-primary" : "ring-g-4/60",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full bg-primary-foreground transition-[scale,opacity] duration-150",
                checked ? "scale-100 opacity-100" : "scale-50 opacity-0",
              )}
            />
          </span>
        )}
      </span>
      {/* Opens under the time picked: eases to its height. */}
      <span
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <span className="block min-h-0 overflow-hidden">{(slot.you || slot.them) && <DayLanes slot={slot} guest={guest} />}</span>
      </span>
    </label>
  )
}

/** The calendars for the day that can be seen, so you can see why the slot is free. */
function DayLanes({ slot, guest }: { slot: ScheduleSlot; guest?: string }) {
  const start = Math.min(DAY_START, Math.floor(slot.at[0]))
  const end = Math.max(DAY_END, Math.ceil(slot.at[1]))
  const hours = end - start
  const pct = (h: number) => `${((Math.max(start, Math.min(end, h)) - start) / hours) * 100}%`
  const width = (a: number, b: number) => `${((Math.min(end, b) - Math.max(start, a)) / hours) * 100}%`
  const lane = (label: string, spans: Span[]) => (
    <span className="flex h-3 items-center gap-2">
      <span className="w-10 shrink-0 truncate text-[10.5px] text-g-4">{label}</span>
      <span className="relative h-1.5 flex-1 rounded-full bg-foreground/[0.06]">
        {spans
          .filter(([a, b]) => b > start && a < end)
          .map(([a, b]) => (
            <span key={`${a}-${b}`} className="absolute inset-y-0 rounded-full bg-g-4/50" style={{ left: pct(a), width: width(a, b) }} />
          ))}
      </span>
    </span>
  )
  const ticks = [9, 12, 15].filter((h) => h > start && h < end)

  return (
    <span className="mt-2.5 ml-[52px] flex flex-col gap-1.5 pb-0.5">
      <span className="relative flex flex-col gap-1">
        {slot.you && lane("You", slot.you)}
        {slot.them && lane(guest ?? "Guest", slot.them)}
        <span className="pointer-events-none absolute inset-y-0 right-0 left-12">
          <span className="absolute -inset-y-0.5 min-w-1 rounded-[3px] bg-primary" style={{ left: pct(slot.at[0]), width: width(...slot.at) }} />
        </span>
      </span>
      <span className="relative ml-12 h-3 text-[10px] leading-3 text-g-4 tabular-nums">
        {ticks.map((h) => (
          <span key={h} className="absolute top-0 -translate-x-1/2" style={{ left: pct(h) }}>
            {`${h}:00`}
          </span>
        ))}
      </span>
    </span>
  )
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn("h-1 w-2.5 rounded-full", className)} />
      {label}
    </span>
  )
}

function Avatar({ initials, name, tone }: { initials: string; name?: string; tone: "you" | "them" }) {
  return (
    <span
      title={name}
      className={cn(
        "flex size-6 items-center justify-center overflow-hidden rounded-full text-[9px] font-semibold",
        tone === "you" ? "bg-foreground text-background" : "bg-primary/15 text-primary",
      )}
    >
      {initials}
    </span>
  )
}

/** A calendar page: the month on a strip, the day under it. */
export function DateBadge({ month, day, active }: { month: string; day: string | number; active?: boolean }) {
  return (
    <span className="flex w-10 shrink-0 flex-col overflow-hidden rounded-[9px] bg-background text-center ring-1 ring-border">
      <span
        className={cn(
          "py-px text-[8.5px] font-semibold tracking-wider uppercase transition-colors duration-200",
          active ? "bg-primary text-primary-foreground" : "bg-secondary text-g-3",
        )}
      >
        {month}
      </span>
      <span className="py-0.5 text-[15px] leading-5 font-semibold text-g-1">{day}</span>
    </span>
  )
}

export function DrawnCheck() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-3.5 shrink-0 text-primary">
      <path
        className="ai-draw"
        pathLength={1}
        d="M3.5 8.5l3 3 6-7"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  )
}

export function BookButton({ busy, label, onClick }: { busy: boolean; label: string; onClick: () => void }) {
  const fade = useAnimation("fade")
  const press = useAnimation("press")
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      {...(busy ? {} : press)}
      className="flex h-9 min-w-[96px] shrink-0 items-center justify-center rounded-full bg-foreground px-4 text-[13px] font-medium text-background shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.16)] outline-hidden transition-colors duration-150 hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-default"
    >
      <span key={busy ? "busy" : label} {...fade} className="flex items-center">
        {busy ? <RingSpinner className="size-4" /> : label}
      </span>
    </button>
  )
}
