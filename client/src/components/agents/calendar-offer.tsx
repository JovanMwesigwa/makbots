"use client"

import { AISchedule, type ScheduleSlot, type ScheduleStatus, type Span } from "@/components/kokonutui/ai-schedule"
import type { ApprovalOutput } from "@/lib/api/types"

type Decide = (approvalId: string, approved: boolean, edit?: { body?: string; choice?: string }) => Promise<boolean>

type Busy = { start: string; end: string }[]

/** What calendar_offer_times stores (the approval's input). */
export interface Offer {
  title: string
  attendees?: string[]
  slots: { id: string; start: string; end: string; note?: string }[]
  /** The user's busy times and their guests' (null where not visible); null when the agent may not see them. */
  busy: { you: Busy; them: Record<string, Busy | null> } | null
  chosen?: string
}

export function offerOf(input: unknown): Offer | null {
  const offer = input as Partial<Offer> | null
  return offer && typeof offer.title === "string" && Array.isArray(offer.slots) && offer.slots.length ? (offer as Offer) : null
}

const HOUR = 3_600_000

/** Busy periods on the day of `day`, as hours of that day (local time). */
function hoursOn(day: Date, busy: Busy): Span[] {
  const midnight = new Date(day)
  midnight.setHours(0, 0, 0, 0)
  const from = midnight.getTime()
  return busy
    .map(({ start, end }): Span => [(Date.parse(start) - from) / HOUR, (Date.parse(end) - from) / HOUR])
    .filter(([a, b]) => b > 0 && a < 24)
    .map(([a, b]): Span => [Math.max(0, a), Math.min(24, b)])
}

function hourOf(d: Date) {
  return d.getHours() + d.getMinutes() / 60
}

const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })

/** "30 min", "1 h", "1 h 30 min", when every time offered is as long. */
function durationOf(offer: Offer): string | undefined {
  const lengths = new Set(offer.slots.map((s) => Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60_000)))
  if (lengths.size !== 1) return undefined
  const [minutes] = lengths
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(" ")
}

/** "ana.lopez@x.com" → Ana Lopez, AL. */
function personOf(email: string) {
  const words = email.split("@")[0].split(/[._-]+/).filter(Boolean)
  const name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || email
  return { name, initials: words.slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("") || "?" }
}

/**
 * Times an agent offered for an event (calendar_offer_times), to pick one in
 * the chat: each with the user's day (and the guest's, where Google shows
 * it) when the agent may see their calendar. Booking approves the time
 * picked, which adds the event; "None of these" turns it down.
 */
export function CalendarOffer({
  approval,
  offer,
  onDecide,
}: {
  approval: ApprovalOutput
  offer: Offer
  onDecide: Decide
}) {
  const guestEmail = offer.attendees?.[0]
  const slots: ScheduleSlot[] = offer.slots.map((s) => {
    const start = new Date(s.start)
    const end = new Date(s.end)
    const them = guestEmail ? offer.busy?.them[guestEmail] : null
    return {
      id: s.id,
      weekday: start.toLocaleDateString(undefined, { weekday: "short" }),
      month: start.toLocaleDateString(undefined, { month: "short" }),
      day: start.getDate(),
      time: `${clock(start)} – ${clock(end)}`,
      at: [hourOf(start), hourOf(start) + (end.getTime() - start.getTime()) / HOUR],
      you: offer.busy ? hoursOn(start, offer.busy.you) : null,
      them: them ? hoursOn(start, them) : null,
      note: s.note,
    }
  })
  const timezone = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
    .formatToParts(new Date(offer.slots[0].start))
    .find((p) => p.type === "timeZoneName")?.value

  let status: ScheduleStatus = "pick"
  let error: string | undefined
  switch (approval.status) {
    case "denied":
      status = "declined"
      error = approval.reason ? `You turned it down: ${approval.reason}` : "You turned these times down."
      break
    case "expired":
      status = "declined"
      error = "Nobody picked a time in time."
      break
    case "approved":
      if (approval.error) {
        status = "failed"
        error = approval.error
      } else status = approval.result === undefined ? "booking" : "booked"
  }

  return (
    <AISchedule
      title={offer.title}
      duration={durationOf(offer)}
      timezone={timezone}
      guest={guestEmail ? personOf(guestEmail) : undefined}
      slots={slots}
      status={status}
      chosen={offer.chosen}
      error={error}
      onBook={async (slot) => {
        if (!(await onDecide(approval.approvalId, true, { choice: slot.id }))) throw new Error("Couldn't book it. Try again.")
      }}
      onDecline={() => void onDecide(approval.approvalId, false)}
    />
  )
}
