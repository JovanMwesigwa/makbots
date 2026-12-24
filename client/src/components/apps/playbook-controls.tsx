"use client"

import * as React from "react"
import { EyeIcon, FlaskConicalIcon, PlusIcon, XIcon, ZapIcon } from "lucide-react"

import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { TimePicker } from "@/components/ui/time-picker"
import { LIVE_TRADING_OFF, LIVE_TRADING_WHY } from "@/lib/early-access"
import type { Playbook, PlaybookField, PlaybookMode } from "@/lib/api/types"
import { cn } from "@/lib/utils"

/** How a trading playbook acts, for its picker, badges and buttons. */
export const MODES: Record<
  PlaybookMode,
  { label: string; badge: string; hint: string; start: string; icon: React.ReactNode }
> = {
  inform: {
    label: "Just tell me",
    badge: "Informs",
    hint: "Reads the markets and tells you what it would do. Never trades.",
    start: "Start watching",
    icon: <EyeIcon />,
  },
  practice: {
    label: "Paper",
    badge: "Practice",
    hint: "Trades on paper at real prices. Nothing is spent.",
    start: "Start on paper",
    icon: <FlaskConicalIcon />,
  },
  live: {
    label: "Live",
    badge: "Live",
    hint: "Trades your real money, within the agent's trading rules. Asks you first if its rules say so.",
    start: "Start live",
    icon: <ZapIcon />,
  },
}

/** Perps or prediction markets, in words. */
export const VENUE_WORDS = {
  perps: "Perps",
  predictions: "Prediction markets",
  both: "Perps and prediction markets",
} as const

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/** "5 minutes", "hour", "4 hours", "day": an interval, after "every". */
export function everyWords(minutes: number): string {
  if (minutes > 0 && minutes % 1440 === 0) return minutes === 1440 ? "day" : `${minutes / 1440} days`
  if (minutes > 0 && minutes % 60 === 0) return minutes === 60 ? "hour" : `${minutes / 60} hours`
  return `${minutes} minutes`
}

/** A setting's name as a label: "the tokens" → "Tokens". */
export function fieldLabel(f: PlaybookField) {
  const label = f.label.replace(/^the /, "")
  return label[0].toUpperCase() + label.slice(1)
}

/**
 * A playbook's settings, top-down: one per row, its name on the left and
 * its control on the right, with a line between rows.
 */
export function SettingRows({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-col divide-y divide-border/60", className)}>{children}</div>
}

export function SettingRow({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string
  hint?: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_15rem] sm:items-center sm:gap-6">
      <div className="flex min-w-0 flex-col">
        <label htmlFor={htmlFor} className="t-label text-g-1">
          {label}
        </label>
        {hint && <span className="t-meta text-g-3">{hint}</span>}
      </div>
      <div className="flex min-w-0 sm:justify-end">{children}</div>
    </div>
  )
}

export function SelectField<T extends string | number>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id?: string
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <NativeSelect
      id={id}
      aria-label={label}
      className="w-full"
      value={String(value)}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value)
        if (picked) onChange(picked.value)
      }}
    >
      {options.map((o) => (
        <NativeSelectOption key={String(o.value)} value={String(o.value)}>
          {o.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

/** A number with its unit: "$ 25", "15 %". */
export function NumberField({
  id,
  label,
  value,
  onChange,
  prefix,
  suffix,
  min,
  max,
  placeholder = "0",
}: {
  id?: string
  label: string
  value: string
  onChange: (value: string) => void
  prefix?: string
  suffix?: string
  min?: number
  max?: number
  placeholder?: string
}) {
  return (
    <InputGroup className="w-full">
      {prefix && (
        <InputGroupAddon>
          <InputGroupText>{prefix}</InputGroupText>
        </InputGroupAddon>
      )}
      <InputGroupInput
        id={id}
        type="number"
        inputMode="decimal"
        aria-label={label}
        className="tabular-nums"
        min={min}
        max={max}
        step="any"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {suffix && (
        <InputGroupAddon align="inline-end">
          <InputGroupText>{suffix}</InputGroupText>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

/** A time of day: hours as a grid and the quarter hours, in a popover. */
export function TimeField({
  id,
  label,
  value,
  onChange,
}: {
  id?: string
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return <TimePicker id={id} label={label} value={value} onChange={onChange} />
}

/**
 * Tags the user types (Enter or a comma adds one, Backspace on an empty
 * box takes the last off), with its suggestions to tap. None: its blank words.
 */
export function TagInput({
  id,
  label,
  value,
  suggestions,
  max,
  maxLength,
  placeholder,
  onChange,
}: {
  id?: string
  label: string
  value: string[]
  suggestions: readonly string[]
  max?: number
  maxLength?: number
  placeholder?: string
  onChange: (value: string[]) => void
}) {
  const [text, setText] = React.useState("")
  const full = max !== undefined && value.length >= max
  /** Adds what was typed or pasted: one tag, or several split by commas. */
  const add = (raw: string) => {
    const next = [...value]
    for (const part of raw.split(",")) {
      const tag = part.trim().replace(/\s+/g, " ").toLowerCase()
      if (tag && !next.includes(tag) && (max === undefined || next.length < max)) next.push(tag)
    }
    if (next.length !== value.length) onChange(next)
    setText("")
  }
  const left = suggestions.filter((s) => !value.includes(s))
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-1.5 py-1 focus-within:ring-2 focus-within:ring-ring/50">
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex h-6 items-center gap-0.5 rounded-md bg-primary/8 pr-0.5 pl-2 t-label text-primary"
          >
            {tag}
            <button
              type="button"
              aria-label={`Remove ${tag}`}
              onClick={() => onChange(value.filter((t) => t !== tag))}
              className="flex size-5 items-center justify-center rounded hover:bg-primary/10"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          aria-label={label}
          value={text}
          disabled={full}
          maxLength={maxLength}
          placeholder={full ? "" : value.length ? "Add another" : placeholder}
          spellCheck={false}
          onChange={(e) => {
            const typed = e.target.value
            if (!typed.includes(",")) return setText(typed)
            // What's after the last comma stays in the box, still being typed.
            const cut = typed.lastIndexOf(",")
            add(typed.slice(0, cut))
            setText(typed.slice(cut + 1).trimStart())
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              add(text)
            } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => text && add(text)}
          className="h-6 min-w-20 flex-1 bg-transparent px-1 t-side text-g-1 outline-none placeholder:text-g-3"
        />
      </div>
      {left.length > 0 && !full && (
        <div className="flex flex-wrap gap-1 sm:justify-end">
          {left.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add(s)}
              className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 t-meta text-g-3 ring-1 ring-border ring-inset transition-colors hover:bg-(--g-hover) hover:text-g-1"
            >
              <PlusIcon className="size-3" />
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Several to pick (days, tokens): each a small toggle. */
export function ToggleChips<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T[]
  options: readonly { value: T; label: string }[]
  onChange: (value: T[]) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 sm:justify-end">
      {options.map((o) => {
        const on = value.includes(o.value)
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
            className={cn(
              "h-8 min-w-10 rounded-lg px-2 t-label ring-1 ring-inset transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50 active:scale-[0.97] motion-reduce:transition-none",
              on
                ? "bg-primary/[0.08] text-primary ring-primary/20"
                : "bg-transparent text-g-3 ring-border hover:bg-(--g-hover) hover:text-g-1",
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A segmented control: one of a few, with a raised thumb on the one picked. */
/** A playbook's modes as Segmented's options (live can't be picked in early access). */
export const modeOptions = (modes: readonly PlaybookMode[]) =>
  modes.map((m) => ({
    value: m,
    label: MODES[m].label,
    icon: MODES[m].icon,
    disabled: m === "live" && LIVE_TRADING_OFF,
    why: LIVE_TRADING_WHY,
  }))

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  /** `disabled`: shown, but can't be picked (`why` says so on hover). */
  options: readonly { value: T; label: string; icon?: React.ReactNode; disabled?: boolean; why?: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit gap-0.5 rounded-lg bg-(--g-tag) p-0.5">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={o.disabled}
            title={o.disabled ? o.why : undefined}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-md px-3 t-label transition-[background-color,box-shadow,color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-45 motion-reduce:transition-none [&_svg]:size-3.5",
              on ? "bg-card text-g-1 shadow-xs ring-1 ring-black/5 dark:ring-white/10" : "text-g-3 enabled:hover:text-g-1",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** "How it works": a playbook's steps (or limits) as a table, a line between rows. */
export function StepTable({ rows }: { rows: { label: string; text: string }[] }) {
  return (
    <dl className="flex flex-col divide-y divide-border/60">
      {rows.map((row) => (
        <div key={row.label} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-4 py-2.5">
          <dt className="t-label text-g-3">{row.label}</dt>
          <dd className="t-side text-g-1">{row.text}</dd>
        </div>
      ))}
    </dl>
  )
}

const UNITS = [
  { value: 1, label: "minutes" },
  { value: 60, label: "hours" },
  { value: 1440, label: "days" },
]
const unitOf = (minutes: number) =>
  minutes >= 1440 && minutes % 1440 === 0 ? 1440 : minutes >= 60 && minutes % 60 === 0 ? 60 : 1

/** How often, in any amount: a number and its unit (minutes, hours, days); given and told in minutes. */
export function IntervalField({
  id,
  label,
  value,
  min = 5,
  onChange,
}: {
  id?: string
  label: string
  value: number
  min?: number
  onChange: (minutes: number) => void
}) {
  const [unit, setUnit] = React.useState(() => unitOf(value || 15))
  const [amount, setAmount] = React.useState(() => (value ? String(value / unitOf(value)) : ""))
  const emit = (text: string, by: number) => onChange(text.trim() === "" ? 0 : Math.round(Number(text) * by))
  return (
    <div className="flex w-full gap-2">
      <InputGroup className="w-20 shrink-0">
        <InputGroupInput
          id={id}
          type="number"
          inputMode="decimal"
          aria-label={`${label}: how many`}
          className="tabular-nums"
          min={unit === 1 ? min : 1}
          step={unit === 1 ? 1 : "any"}
          placeholder={String(min)}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value)
            emit(e.target.value, unit)
          }}
        />
      </InputGroup>
      <SelectField
        label={`${label}: unit`}
        value={unit}
        options={UNITS}
        onChange={(next) => {
          setUnit(next)
          emit(amount, next)
        }}
      />
    </div>
  )
}

const WEEKDAY_OPTIONS = WEEKDAYS.map((day, i) => ({ value: i, label: day }))

/** A setting's control, by its kind. */
export function FieldControl({
  id,
  field,
  value,
  onChange,
}: {
  id: string
  field: PlaybookField
  value: string | number | string[] | undefined
  onChange: (value: string | number | string[]) => void
}) {
  const label = fieldLabel(field)
  const options = (field.options ?? []).map((o) => {
    const words = field.optionLabels?.[String(o)] ?? String(o)
    return { value: String(o), label: words[0].toUpperCase() + words.slice(1) }
  })
  switch (field.kind) {
    case "usd":
    case "percent":
      return (
        <NumberField
          id={id}
          label={label}
          prefix={field.kind === "usd" ? "$" : undefined}
          suffix={field.kind === "percent" ? "%" : undefined}
          min={field.min}
          max={field.max}
          value={value === undefined ? "" : String(value)}
          onChange={(v) => onChange(v === "" ? "" : Number(v))}
        />
      )
    case "time":
      return <TimeField id={id} label={label} value={value as string} onChange={onChange} />
    case "weekday":
      return <SelectField id={id} label={label} value={value as number} options={WEEKDAY_OPTIONS} onChange={onChange} />
    case "interval":
      return <IntervalField id={id} label={label} value={Number(value)} min={field.min} onChange={onChange} />
    case "token":
      return <SelectField id={id} label={label} value={value as string} options={options} onChange={onChange} />
    case "tokens":
    case "choices":
      return <ToggleChips label={label} value={(value as string[]) ?? []} options={options} onChange={onChange} />
    case "tags":
      return (
        <TagInput
          id={id}
          label={label}
          value={(value as string[]) ?? []}
          suggestions={(field.options ?? []).map(String)}
          max={field.maxItems}
          maxLength={field.maxLength}
          placeholder={field.blank ? `Type or pick · empty: ${field.blank}` : "Type or pick"}
          onChange={onChange}
        />
      )
    case "choice":
      return <SelectField id={id} label={label} value={value as string} options={options} onChange={onChange} />
    case "market":
    case "text":
      return (
        <Input
          id={id}
          aria-label={label}
          className={cn("w-full", field.kind === "market" && "uppercase placeholder:normal-case")}
          maxLength={field.maxLength ?? 32}
          placeholder={field.kind === "market" ? "BTC" : (field.blank ?? "")}
          spellCheck={false}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      )
  }
}

/** A move in a price: "+0.5%", "-3.2%" (or with a real minus sign). */
const MOVE = /([+\-−]\d+(?:\.\d+)?%)/

/** Text with its price moves coloured: rises green, falls red, no change as it is. */
export function PriceMoves({ text }: { text: string }) {
  return text.split(MOVE).map((piece, i) => {
    if (i % 2 === 0) return piece
    const change = Number(piece.replace("−", "-").replace("%", ""))
    return (
      <span
        key={i}
        className={cn(
          "tabular-nums",
          change > 0 && "text-emerald-600 dark:text-emerald-400",
          change < 0 && "text-red-600 dark:text-red-400",
        )}
      >
        {piece}
      </span>
    )
  })
}

const STATUS: Record<Playbook["status"], { label: string; className: string; dot: string }> = {
  active: {
    label: "Active",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    dot: "bg-emerald-500",
  },
  paused: { label: "Paused", className: "bg-(--g-tag) text-g-3", dot: "bg-g-4" },
  done: { label: "Done", className: "bg-primary/10 text-primary", dot: "bg-primary" },
}

/** A playbook's state as a small pill: Active (green), Paused, or Done (a safety net that went off). */
export function StatusBadge({ status }: { status: Playbook["status"] }) {
  const s = STATUS[status]
  return (
    <span className={cn("flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-[550]", s.className)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", s.dot)} />
      {s.label}
    </span>
  )
}
