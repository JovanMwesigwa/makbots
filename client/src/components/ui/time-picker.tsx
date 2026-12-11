"use client"

import * as React from "react"
import { ChevronDownIcon, ClockIcon } from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"))
const MINUTES = ["00", "15", "30", "45"]

const CELL =
  "flex h-8 items-center justify-center rounded-md t-label tabular-nums transition-colors duration-100 outline-none focus-visible:ring-2 focus-visible:ring-primary/50 motion-reduce:transition-none"

/**
 * A time of day, "HH:MM" (24-hour): a field that opens onto the hours as a
 * grid and the quarter hours, instead of a long list. Picking the minutes
 * closes it; picking an hour keeps it open to pick them.
 */
export function TimePicker({
  id,
  value,
  onChange,
  label = "Time",
  className,
}: {
  id?: string
  value: string
  onChange: (value: string) => void
  label?: string
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [hour = "09", minute = "00"] = value.split(":")
  const set = (h: string, m: string) => onChange(`${h}:${m}`)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            id={id}
            type="button"
            aria-label={`${label}: ${value}. Change`}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-sm text-g-1 transition-colors outline-none hover:bg-(--g-hover) focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:border-ring dark:bg-input/30",
              className,
            )}
          />
        }
      >
        <ClockIcon aria-hidden="true" className="size-3.5 text-g-3" />
        <span className="flex-1 text-left tabular-nums">{value}</span>
        <ChevronDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 gap-3 p-3">
        <div className="flex flex-col gap-1.5">
          <span className="t-caption text-g-3">Hour</span>
          <div role="radiogroup" aria-label="Hour" className="grid grid-cols-6 gap-1">
            {HOURS.map((h) => (
              <button
                key={h}
                type="button"
                role="radio"
                aria-checked={h === hour}
                onClick={() => set(h, minute)}
                className={cn(CELL, h === hour ? "bg-primary text-primary-foreground" : "text-g-2 hover:bg-(--g-hover) hover:text-g-1")}
              >
                {h}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-3">
          <span className="t-caption text-g-3">Minute</span>
          <div role="radiogroup" aria-label="Minute" className="grid grid-cols-4 gap-1">
            {MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={m === minute}
                onClick={() => {
                  set(hour, m)
                  setOpen(false)
                }}
                className={cn(CELL, m === minute ? "bg-primary text-primary-foreground" : "text-g-2 hover:bg-(--g-hover) hover:text-g-1")}
              >
                :{m}
              </button>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
