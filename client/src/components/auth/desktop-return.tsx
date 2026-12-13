"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"

/** Only paths on this site. */
const sitePath = (value: string | null) =>
  value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : undefined

/**
 * Connecting an app from the desktop app, done in the browser: opens
 * makbots-desktop://open?path=… (the browser asks first), which takes the
 * app to the page that started it, with how it went (?connected or
 * ?connect_error). Nothing secret in it: the connection is already stored.
 */
export function DesktopReturn() {
  const [state, setState] = React.useState<{ link?: string; error?: string; ready: boolean }>({ ready: false })

  React.useEffect(() => {
    const to = sitePath(new URLSearchParams(window.location.search).get("to"))
    const link = to ? `makbots-desktop://open?path=${encodeURIComponent(to)}` : undefined
    const error = to ? (new URL(to, window.location.origin).searchParams.get("connect_error") ?? undefined) : undefined
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ link, error, ready: true })
    if (link) window.location.assign(link)
  }, [])

  if (!state.ready) return null
  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Back to Makbots</h2>
        <p className="t-body text-g-3">
          {!state.link
            ? "This link is missing where to go. Open Makbots to carry on."
            : state.error
              ? `${state.error} Makbots shows the details; you can close this tab.`
              : "Your browser asks to open Makbots. Once it does, the app is connected there, and you can close this tab."}
        </p>
      </div>
      {state.link && (
        <Button size="lg" className="h-10 w-full" nativeButton={false} render={<a href={state.link} />}>
          Open Makbots
        </Button>
      )}
    </div>
  )
}
