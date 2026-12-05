"use client"

import { CheckIcon } from "lucide-react"

import { ChainLogo } from "@/components/apps/crypto-logos"
import { ALTANA_FAMILIES } from "@/lib/altana"
import type { AltanaChainKey } from "@/lib/api/types"
import { cn } from "@/lib/utils"

export type ChainMode = "testnet" | "mainnet"

/** The networks a pick stands for: each picked chain's testnet or mainnet. */
export function pickedNetworks(mode: ChainMode, families: string[]): AltanaChainKey[] {
  return ALTANA_FAMILIES.filter((f) => families.includes(f.key) && !f.soon).flatMap((f) => (f[mode] ? [f[mode]] : []))
}

/** Every chain that has this kind of network (and isn't coming soon). */
export const familiesWith = (mode: ChainMode) => ALTANA_FAMILIES.filter((f) => f[mode] && !f.soon).map((f) => f.key)

/**
 * Which chains a new Altana wallet's agents may use: testnet or mainnet,
 * and a chip per chain. The wallet itself works on all of them; this is
 * what's on from the start, and the app's settings change it after.
 */
export function AltanaChainPicker({
  mode,
  families,
  disabled = false,
  onChange,
}: {
  mode: ChainMode
  families: string[]
  disabled?: boolean
  onChange: (mode: ChainMode, families: string[]) => void
}) {
  const switchMode = (next: ChainMode) => {
    if (next === mode) return
    // What was picked, where the other kind has it; else every chain that does.
    const kept = families.filter((f) => familiesWith(next).includes(f))
    onChange(next, kept.length ? kept : familiesWith(next))
  }
  const toggle = (key: string) =>
    onChange(mode, families.includes(key) ? families.filter((f) => f !== key) : [...families, key])

  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-foreground/[0.03] px-3 py-2.5 ring-1 ring-border/60">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium text-g-1">Chains</span>
        <div role="radiogroup" aria-label="Network" className="flex rounded-full bg-foreground/[0.05] p-0.5">
          {(["testnet", "mainnet"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              disabled={disabled}
              onClick={() => switchMode(m)}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50",
                mode === m ? "bg-background text-g-1 shadow-xs" : "text-g-3 hover:text-g-1",
              )}
            >
              {m === "testnet" ? "Testnet" : "Mainnet"}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {ALTANA_FAMILIES.map((f) => {
          const available = !!f[mode] && !f.soon
          const on = available && families.includes(f.key)
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              disabled={disabled || !available}
              onClick={() => toggle(f.key)}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] ring-1 transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50",
                on ? "bg-primary/[0.06] text-g-1 ring-primary/40" : "bg-background text-g-2 ring-border/70 hover:text-g-1",
                !available && "opacity-45",
              )}
            >
              <ChainLogo family={f.key} className="size-5" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              {available ? (
                <span
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-full transition-colors",
                    on ? "bg-primary text-primary-foreground" : "ring-1 ring-border",
                  )}
                >
                  {on && <CheckIcon className="size-2.5" strokeWidth={3} />}
                </span>
              ) : (
                <span className="shrink-0 text-[10.5px] text-g-4">{f.soon || mode === "mainnet" ? "Soon" : "Mainnet"}</span>
              )}
            </button>
          )
        })}
      </div>
      {mode === "mainnet" && <p className="text-[11.5px] text-amber-600 dark:text-amber-400">Real money</p>}
    </div>
  )
}
