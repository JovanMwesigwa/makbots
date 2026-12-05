"use client"

/**
 * Ported from Kokonut UI's AI Model Selector (MIT, https://kokonutui.com):
 * no motion (the app's Popover, which also escapes the composer's clipping,
 * and CSS), the app's tokens, no demo models and no effort track (agents
 * have no effort setting). Lists run long (OpenRouter has hundreds), so
 * they scroll, grouped, with a search box past a dozen.
 *
 *   <AIModelSelector
 *     groups={[{ label: "Anthropic", models: [{ id: "ANTHROPIC:claude-sonnet-5-5", name: "Claude Sonnet 5.5", icon }] }]}
 *     value="ANTHROPIC:claude-sonnet-5-5"
 *     onChange={(id) => save(id)}
 *   />
 */

import * as React from "react"
import { ChevronDownIcon, SearchIcon, SparklesIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface ModelOption {
  id: string
  name: string
  /** One line under the name. */
  description?: string
  /** A mark before the name (the provider's), else a sparkle. */
  icon?: React.ReactNode
}

export interface ModelGroup {
  /** e.g. the provider's name; left out for a group without a heading. */
  label?: string
  models: ModelOption[]
}

export interface AIModelSelectorProps {
  groups: ModelGroup[]
  /** The selected model's id. */
  value: string
  onChange: (id: string) => void
  /** Saving the last pick: the trigger shows a spinner. */
  pending?: boolean
  /** Lists are being fetched. */
  loading?: boolean
  /** Can't be changed (shown as a label, `disabledReason` as its title). */
  disabled?: boolean
  disabledReason?: string
  className?: string
}

/** Past this many models the list gets a search box. */
const SEARCH_FROM = 12

function Mark({ model }: { model: ModelOption | undefined }) {
  return (
    <span className="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5">
      {model?.icon ?? <SparklesIcon aria-hidden="true" className="text-primary" />}
    </span>
  )
}

export function AIModelSelector({
  groups,
  value,
  onChange,
  pending = false,
  loading = false,
  disabled = false,
  disabledReason,
  className,
}: AIModelSelectorProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const all = groups.flatMap((g) => g.models)
  const current = all.find((m) => m.id === value)
  const optionRefs = React.useRef(new Map<string, HTMLButtonElement>())

  const q = query.trim().toLowerCase()
  const shown = groups
    .map((g) => ({
      ...g,
      models: q ? g.models.filter((m) => `${m.name} ${m.description ?? ""} ${g.label ?? ""}`.toLowerCase().includes(q)) : g.models,
    }))
    .filter((g) => g.models.length)
  const flat = shown.flatMap((g) => g.models)

  const pick = (id: string) => {
    setOpen(false)
    setQuery("")
    if (id !== value) onChange(id)
  }

  // Up and Down move through the models, like a radio group.
  const onOptionKey = (event: React.KeyboardEvent, id: string) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    const at = flat.findIndex((m) => m.id === id)
    const next = flat[(at + step + flat.length) % flat.length]
    if (next) optionRefs.current.get(next.id)?.focus()
  }

  const label = (
    <>
      <Mark model={current} />
      <span className="max-w-32 truncate font-medium sm:max-w-44">{current?.name ?? (loading ? "Loading models…" : "Choose a model")}</span>
    </>
  )

  if (disabled)
    return (
      <span title={disabledReason} className={cn("flex h-8 items-center gap-1.5 px-2.5 text-xs text-g-2", className)}>
        {label}
      </span>
    )

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery("")
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`Model: ${current?.name ?? "none"}. Change`}
            className={cn(
              "group flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-g-2 transition-colors duration-150",
              "outline-none hover:bg-foreground/5 hover:text-g-1 focus-visible:ring-2 focus-visible:ring-primary/50",
              "data-popup-open:bg-foreground/5 data-popup-open:text-g-1",
              className,
            )}
          />
        }
      >
        {label}
        {pending ? (
          <RingSpinner className="size-3 text-g-3" />
        ) : (
          <ChevronDownIcon
            aria-hidden="true"
            className="size-3 opacity-50 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-popup-open:rotate-180"
          />
        )}
      </PopoverTrigger>
      {/* Opens upward: the composer sits at the bottom of the chat. */}
      <PopoverContent side="top" align="start" sideOffset={8} className="w-80 max-w-[calc(100vw-2rem)] gap-0 rounded-2xl p-1">
        {all.length > SEARCH_FROM && (
          <label className="mb-1 flex h-9 items-center gap-2 rounded-xl bg-foreground/[0.04] px-2.5 text-xs text-g-3 focus-within:ring-2 focus-within:ring-primary/40">
            <SearchIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && flat[0]) {
                  e.preventDefault()
                  optionRefs.current.get(flat[0].id)?.focus()
                }
              }}
              placeholder="Search models"
              aria-label="Search models"
              className="min-w-0 flex-1 bg-transparent text-g-1 outline-none placeholder:text-g-4"
            />
          </label>
        )}
        <div role="radiogroup" aria-label="Model" className="max-h-80 overflow-y-auto overscroll-contain">
          {loading && all.length === 0 && (
            <p className="flex items-center gap-2 px-2.5 py-3 text-xs text-g-3">
              <RingSpinner className="size-3" /> Loading models…
            </p>
          )}
          {!loading && flat.length === 0 && <p className="px-2.5 py-3 text-xs text-g-3">No models match.</p>}
          {shown.map((group, g) => (
            <div key={group.label ?? `group-${g}`} role="presentation">
              {group.label && <p className="px-2.5 pt-2 pb-1 text-[11px] text-g-4">{group.label}</p>}
              {group.models.map((model) => {
                const selected = model.id === value
                return (
                  <button
                    key={model.id}
                    ref={(node) => {
                      if (node) optionRefs.current.set(model.id, node)
                      else optionRefs.current.delete(model.id)
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected || (!flat.some((m) => m.id === value) && model.id === flat[0]?.id) ? 0 : -1}
                    onClick={() => pick(model.id)}
                    onKeyDown={(event) => onOptionKey(event, model.id)}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none transition-colors duration-150 hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]"
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center self-start pt-1">
                      <Mark model={model} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-g-1">{model.name}</span>
                      {model.description && <span className="block truncate text-xs text-g-3">{model.description}</span>}
                    </span>
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      {selected && (
                        <svg aria-hidden="true" className="size-4 text-primary" fill="none" viewBox="0 0 16 16">
                          <path
                            className="ai-draw"
                            pathLength={1}
                            d="M3.5 8.5 6.5 11.5 12.5 4.5"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={1.75}
                          />
                        </svg>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export default AIModelSelector
