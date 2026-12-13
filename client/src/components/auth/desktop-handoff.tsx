"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"

/**
 * Hands a Google sign-in done in the browser back to the desktop app: opens
 * makbots-desktop://signin?code=… (the browser asks first), and offers a
 * button in case that prompt was dismissed. The code is useless without the
 * secret the app kept, so it's safe in this address.
 */
export function DesktopHandoff() {
  const [link, setLink] = React.useState<string>()

  React.useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code")
    if (!code) return
    const url = `makbots-desktop://signin?code=${encodeURIComponent(code)}`
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLink(url)
    window.location.href = url
  }, [])

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Back to Makbots</h2>
        <p className="t-body text-g-3">
          {link
            ? "Your browser asks to open Makbots. Once it does, you're signed in there, and you can close this tab."
            : "This link is missing its sign-in code. Start again from the Makbots app."}
        </p>
      </div>
      {link && (
        <Button size="lg" className="h-10 w-full" nativeButton={false} render={<a href={link} />}>
          Open Makbots
        </Button>
      )}
    </div>
  )
}
