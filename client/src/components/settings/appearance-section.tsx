"use client"

import * as React from "react"
import { LaptopIcon, MoonIcon, SunIcon } from "lucide-react"
import { useTheme } from "next-themes"

import { SettingsGroup } from "@/components/settings/ai-section"
import { PaperTabs } from "@/components/ui/paper-tabs"

const THEMES = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: LaptopIcon },
] as const

const subscribe = () => () => {}

/** Settings → Appearance: light, dark, or follow the device. Only colours transition (200ms). */
export function AppearanceSection() {
  const { theme, setTheme } = useTheme()
  // The saved theme is only known in the browser; render nothing selected on the server.
  const mounted = React.useSyncExternalStore(subscribe, () => true, () => false)

  function choose(value: string) {
    if (!value || value === theme) return
    const root = document.documentElement
    root.classList.add("theme-switching")
    setTheme(value)
    window.setTimeout(() => root.classList.remove("theme-switching"), 250)
  }

  return (
    <SettingsGroup title="Theme" footnote="System follows your device's light or dark setting.">
      <div className="px-5 py-4">
        <PaperTabs
          label="Theme"
          tabs={THEMES}
          value={mounted ? (THEMES.find((t) => t.value === theme)?.value ?? null) : null}
          onValueChange={choose}
        />
      </div>
    </SettingsGroup>
  )
}
