"use client"

import * as React from "react"

/** Only paths on this site: never another origin (open redirect). */
const safe = (next: string | null) => (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : undefined)

/**
 * ?next= (where to go after signing in or up), read once from the address
 * (the page renders without it on the server), and `withNext` to carry it
 * to the other form.
 */
export function useNext() {
  const [next, setNext] = React.useState<string>()
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNext(safe(new URLSearchParams(window.location.search).get("next")))
  }, [])
  const withNext = (path: string) => (next ? `${path}?next=${encodeURIComponent(next)}` : path)
  return { next, withNext }
}
