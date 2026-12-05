import Link from "next/link"

import { Button } from "@/components/ui/button"

/** e.g. an agent that isn't in your organisation (or was removed). */
export default function NotFound() {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="t-title text-g-1">That isn&apos;t here</h1>
      <p className="max-w-sm t-body text-g-3">The agent or page you opened doesn&apos;t exist in your organisation.</p>
      <Button nativeButton={false} render={<Link href="/" />}>
        Back to your agents
      </Button>
    </main>
  )
}
