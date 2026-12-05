"use client"

import { Button } from "@/components/ui/button"

/** When the dashboard can't load (e.g. the API is down). */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex h-dvh items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <h1 className="t-title text-g-1">Makbots didn&apos;t load</h1>
        <p className="t-body text-g-3">{error.message || "Something went wrong."}</p>
        <Button onClick={reset}>Try again</Button>
      </div>
    </main>
  )
}
