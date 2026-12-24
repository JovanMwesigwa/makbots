"use client"

import * as React from "react"
import { reportError } from "@/lib/analytics"

/** When the whole app fails to render: say so, offer a reload, and report it (PostHog). */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  React.useEffect(() => {
    reportError(error)
  }, [error])
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: 24, textAlign: "center" }}>
          <p style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Something went wrong</p>
          <p style={{ margin: 0, fontSize: 14, opacity: 0.7 }}>We&apos;ve been told. Try again, or reload the page.</p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ marginTop: 4, padding: "8px 16px", borderRadius: 10, border: 0, background: "#3b6fd8", color: "#fff", fontSize: 14, cursor: "pointer" }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  )
}
