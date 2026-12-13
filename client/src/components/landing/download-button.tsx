"use client"

import * as React from "react"
import { Download } from "lucide-react"

import { Button } from "@/components/ui/button"
import { DOWNLOADS, type DownloadKey } from "@/lib/downloads"

/** The visitor's computer, best guess (Mac until the browser says otherwise). */
function detect(): DownloadKey {
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.userAgent
  if (/win/i.test(platform)) return "windows"
  if (/linux|x11/i.test(platform) && !/android/i.test(platform)) return "linux-appimage"
  return "mac-arm"
}

const href = (key: DownloadKey) => `/api/download/${key}`

/**
 * "Download for macOS" (or the visitor's own platform). A visit back from /api/download with
 * ?download=unavailable says the build isn't out yet.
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

  return (
    <div className="flex flex-col items-center gap-3">
      <Button
        size="lg"
        className={size === "lg" ? "h-12 rounded-full px-6 text-[15px] shadow-[0_8px_24px_-8px_#3d6bcf80]" : "h-9 rounded-full px-4"}
        nativeButton={false}
        render={<a href={href(key)} />}
      >
        <Download data-icon="inline-start" />
        Download for {main.label}
      </Button>
      {unavailable && (
        <p role="status" className="t-meta text-(--g-st-needs-text)">
          That download isn&apos;t out yet. It&apos;s coming soon.
        </p>
      )}
    </div>
  )
}
