"use client"

import NextError from "next/error"
import posthog from "posthog-js"
import { useEffect } from "react"

/** When the root layout, or a page with no closer error boundary, fails to render. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    posthog.captureException(error)
  }, [error])

  return (
    <html lang="en">
      <body>
        <NextError statusCode={0} />
      </body>
    </html>
  )
}
