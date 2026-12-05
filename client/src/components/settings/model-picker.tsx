"use client"

import * as React from "react"
import { SearchIcon } from "lucide-react"

import { ProviderIcon } from "@/components/settings/provider-icon"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox"
import { cn } from "@/lib/utils"
import type { AiProvider, ProviderModelList } from "@/lib/api/types"

/** The "use the organisation default" choice. */
export const USE_DEFAULT = "__default__"

interface ModelItem {
  /** "PROVIDER:model-id", or USE_DEFAULT. */
  value: string
  label: string
}

interface ModelGroup {
  value: string
  label: string
  provider?: AiProvider
  items: ModelItem[]
}

/** "PROVIDER:model-id" → its parts (model ids may themselves contain ":"). */
export function splitModelValue(value: string): { provider: AiProvider; model: string } {
  const at = value.indexOf(":")
  return { provider: value.slice(0, at) as AiProvider, model: value.slice(at + 1) }
}

/**
 * Pick a model from every connected provider, searchable, grouped by
 * provider: lists can run to hundreds of models (OpenRouter), so it's a
 * combobox, not a plain select. Values are "PROVIDER:model-id".
 */
export function ModelPicker({
  value,
  onChange,
  lists,
  loading = false,
  defaultOption,
  current,
  disabled,
  placeholder = "Choose a model",
  size = "default",
  className,
  ...aria
}: {
  value: string | null
  onChange: (value: string) => void
  lists: ProviderModelList[] | undefined
  loading?: boolean
  /** Offer "use the default" first, with this label. */
  defaultOption?: string
  /** Label for a value no list contains (a model the provider no longer lists). */
  current?: string
  disabled?: boolean
  placeholder?: string
  size?: "default" | "sm"
  className?: string
  "aria-label"?: string
  id?: string
}) {
  const groups = React.useMemo(() => {
    const out: ModelGroup[] = []
    if (defaultOption) out.push({ value: "default", label: "", items: [{ value: USE_DEFAULT, label: defaultOption }] })
    for (const list of lists ?? []) {
      if (list.models.length === 0) continue
      out.push({
        value: list.provider,
        label: list.name,
        provider: list.provider,
        items: list.models.map((m) => ({ value: `${list.provider}:${m.id}`, label: m.name })),
      })
    }
    const listed = out.some((g) => g.items.some((i) => i.value === value))
    if (value && !listed && value !== USE_DEFAULT) {
      out.push({ value: "current", label: "Current", items: [{ value, label: current ?? splitModelValue(value).model }] })
    }
    return out
  }, [lists, defaultOption, current, value])

  const selected = groups.flatMap((g) => g.items).find((i) => i.value === value) ?? null

  return (
    <Combobox<ModelItem>
      items={groups}
      value={selected}
      onValueChange={(item) => item && onChange(item.value)}
      itemToStringLabel={(item) => item.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      disabled={disabled}
    >
      <ComboboxTrigger
        render={
          <Button
            variant="outline"
            size={size}
            className={cn("w-full justify-between gap-2 font-normal", className)}
            aria-label={aria["aria-label"]}
            id={aria.id}
          />
        }
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>
          {selected?.label ?? (loading ? "Loading models…" : placeholder)}
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="min-w-72">
        <ComboboxInput placeholder="Search models" showTrigger={false}>
          <SearchIcon className="order-first ml-2 size-4 shrink-0 text-muted-foreground" />
        </ComboboxInput>
        <ComboboxEmpty>{loading ? "Loading models…" : "No models match."}</ComboboxEmpty>
        <ComboboxList>
          {(group: ModelGroup) => (
            <ComboboxGroup key={group.value} items={group.items}>
              {group.label && (
                <ComboboxLabel className="flex items-center gap-1.5">
                  {group.provider && (
                    <ProviderIcon provider={group.provider} className="size-4 bg-transparent [&_svg]:size-3.5" />
                  )}
                  {group.label}
                </ComboboxLabel>
              )}
              <ComboboxCollection>
                {(item: ModelItem) => (
                  <ComboboxItem key={item.value} value={item}>
                    <span className="truncate">{item.label}</span>
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
