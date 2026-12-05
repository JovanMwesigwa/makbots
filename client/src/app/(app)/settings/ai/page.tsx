import { Suspense } from "react"
import type { Metadata } from "next"

import { SettingsPageSkeleton } from "@/components/settings/settings-page"
import { AiAccountsPage } from "@/components/settings/sections"
import { Prefetch, trpc } from "@/trpc/server"

export const metadata: Metadata = { title: "AI accounts · Settings" }

/** Provider names come prefetched; each key's models load in the browser (providers can be slow). */
export default function Page() {
  return (
    <Suspense fallback={<SettingsPageSkeleton title="AI accounts" />}>
      <Prefetch queries={[trpc.ai.providers.queryOptions()]}>
        <AiAccountsPage />
      </Prefetch>
    </Suspense>
  )
}
