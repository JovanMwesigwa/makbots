"use client"

import * as React from "react"
import { CheckIcon, ChevronDownIcon, Download } from "lucide-react"
import posthog from "posthog-js"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DOWNLOADS, type DownloadKey } from "@/lib/downloads"
import { cn } from "@/lib/utils"

/** The visitor's computer, best guess (Mac until the browser says otherwise). */
function detect(): DownloadKey {
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.userAgent
  if (/win/i.test(platform)) return "windows"
  if (/linux|x11/i.test(platform) && !/android/i.test(platform)) return "linux-appimage"
  return "mac-arm"
}

const href = (key: DownloadKey) => `/api/download/${key}`

const trackDownload = (platform: DownloadKey, source: "button" | "menu") =>
  posthog.capture("download_clicked", { platform, source })

/** The builds by system, in the menu's order. */
const SYSTEMS = (["mac", "windows", "linux"] as const).map((os) => ({
  os,
  label: DOWNLOADS.find((d) => d.os === os)!.label,
  builds: DOWNLOADS.filter((d) => d.os === os),
}))

/**
 * "Download for macOS" (or the visitor's own platform), and beside it a
 * menu of every build (Intel Macs, Windows, Linux's .deb and AppImage). A
 * visit back from /api/download with ?download=unavailable says the build
 * isn't out yet.
 */
export function DownloadButton({ size = "lg" }: { size?: "lg" | "default" }) {
  const [key, setKey] = React.useState<DownloadKey>("mac-arm")
  const [unavailable, setUnavailable] = React.useState(false)
  React.useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    setKey(detect())
    setUnavailable(new URLSearchParams(window.location.search).get("download") === "unavailable")
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [])
  const main = DOWNLOADS.find((d) => d.key === key)!
  const large = size === "lg"

  return (
    <div className="flex flex-col items-center gap-3">
      {/* One pill, split: the download, and the other systems. */}
      <div className={cn("flex items-stretch rounded-full", large && "shadow-[0_8px_24px_-8px_#3d6bcf80]")}>
        <Button
          size="lg"
          className={cn("rounded-l-full rounded-r-none", large ? "h-12 pr-5 has-data-[icon=inline-start]:pl-6 text-[15px]" : "h-9 pr-3 has-data-[icon=inline-start]:pl-4")}
          nativeButton={false}
          render={<a href={href(key)} onClick={() => trackDownload(key, "button")} />}
        >
          <Download data-icon="inline-start" />
          Download for {main.label}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="lg"
                aria-label="Other systems"
                className={cn(
                  "group rounded-l-none rounded-r-full border-l border-white/25",
                  large ? "h-12 pr-4 pl-3" : "h-9 pr-3 pl-2",
                )}
              />
            }
          >
            <ChevronDownIcon className="transition-transform duration-200 group-data-popup-open:rotate-180" aria-hidden />
          </DropdownMenuTrigger>
          {/* Its own dark theme: the menu opens outside the always-dark page. */}
          <DropdownMenuContent data-theme="dark" align="end" sideOffset={8} className="dark w-60 rounded-xl p-1">
            {SYSTEMS.map((system, i) => (
              <React.Fragment key={system.os}>
                {i > 0 && <DropdownMenuSeparator />}
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[11px] font-normal">{system.label}</DropdownMenuLabel>
                  {system.builds.map((build) => (
                    <DropdownMenuItem
                      key={build.key}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5"
                      render={<a href={href(build.key)} onClick={() => trackDownload(build.key, "menu")} />}
                    >
                      <Download className="size-3.5 text-g-3" aria-hidden />
                      <span className="flex-1 text-sm text-g-1">
                        {system.label} <span className="text-g-3">· {build.detail}</span>
                      </span>
                      {build.key === key && <CheckIcon className="size-3.5 text-g-3" aria-label="Your system" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </React.Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {unavailable && (
        <p role="status" className="t-meta text-(--g-st-needs-text)">
          That download isn&apos;t out yet. It&apos;s coming soon.
        </p>
      )}
    </div>
  )
}
