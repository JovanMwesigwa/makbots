"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

export interface PaperTab<T extends string> {
  value: T
  label: string
  icon?: React.ComponentType<{ className?: string }>
  /** Before the label, in place of an icon: e.g. an avatar. */
  leading?: React.ReactNode
  /** After the label: e.g. a count. */
  trailing?: React.ReactNode
}

/**
 * A paper tab switcher: a soft recessed track with a raised sheet of paper
 * under the item picked, which slides (CSS only) to the next one. One choice
 * at a time, like radio buttons: arrow keys move it. Scrolls sideways when
 * it doesn't fit (phones).
 *
 *   <PaperTabs label="Theme" value={theme} onValueChange={setTheme}
 *     tabs={[{ value: "light", label: "Light", icon: SunIcon }, …]} />
 */
export function PaperTabs<T extends string>({
  tabs,
  value,
  onValueChange,
  label,
  className,
}: {
  tabs: readonly PaperTab<T>[]
  /** null: nothing picked yet (e.g. before the saved theme is known). */
  value: T | null
  onValueChange: (value: T) => void
  /** What it picks, for screen readers. */
  label: string
  className?: string
}) {
  const track = React.useRef<HTMLDivElement>(null)
  // Which tabs there are, and what they say: re-placed when that changes, not on every new array.
  const keys = tabs.map((t) => `${t.value}:${t.label}`).join("|")
  const items = React.useRef(new Map<T, HTMLButtonElement>())
  const [sheet, setSheet] = React.useState<{ left: number; width: number } | null>(null)
  // Placed where it starts without sliding there; it slides from then on.
  const [settled, setSettled] = React.useState(false)
  React.useEffect(() => {
    if (!sheet || settled) return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [sheet, settled])

  // Where the paper sits: under the item picked, kept there as sizes change.
  React.useLayoutEffect(() => {
    const place = () => {
      const item = value ? items.current.get(value) : undefined
      const next = item ? { left: item.offsetLeft, width: item.offsetWidth } : null
      setSheet((prev) => (prev?.left === next?.left && prev?.width === next?.width ? prev : next))
    }
    place()
    const observer = new ResizeObserver(place)
    if (track.current) observer.observe(track.current)
    return () => observer.disconnect()
  }, [value, keys])

  // The item picked stays in view when the track scrolls.
  React.useEffect(() => {
    const item = value ? items.current.get(value) : undefined
    item?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" })
  }, [value])

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
    if (!step) return
    event.preventDefault()
    const at = tabs.findIndex((t) => t.value === value)
    const next = tabs[(at + step + tabs.length) % tabs.length]
    onValueChange(next.value)
    items.current.get(next.value)?.focus()
  }

  return (
    <div
      ref={track}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "relative inline-flex max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-full bg-foreground/[0.05] p-1 ring-1 ring-border/50 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-1 left-0 rounded-full bg-background shadow-[0_1px_2px_rgb(0_0_0/0.08),0_2px_6px_-2px_rgb(0_0_0/0.08)] ring-1 ring-border/70 motion-reduce:transition-none",
          settled && "transition-[translate,width,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]",
          sheet ? "opacity-100" : "opacity-0",
        )}
        style={sheet ? { width: sheet.width, translate: `${sheet.left}px 0` } : undefined}
      />
      {tabs.map(({ value: v, label: text, icon: Icon, leading, trailing }) => {
        const picked = v === value
        return (
          <button
            key={v}
            ref={(el) => {
              if (el) items.current.set(v, el)
              else items.current.delete(v)
            }}
            type="button"
            role="radio"
            aria-checked={picked}
            // One stop for Tab; arrow keys move between them.
            tabIndex={picked || (value === null && v === tabs[0]?.value) ? 0 : -1}
            onClick={() => onValueChange(v)}
            className={cn(
              "relative flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 t-label whitespace-nowrap outline-hidden transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring/50 [&>svg]:size-3.5 [&>svg]:shrink-0",
              picked ? "text-g-1" : "text-g-3 hover:text-g-1",
            )}
          >
            {Icon && <Icon />}
            {leading}
            {text}
            {trailing}
          </button>
        )
      })}
    </div>
  )
}
