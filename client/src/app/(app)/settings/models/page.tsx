import { Suspense } from "react"
import type { Metadata } from "next"

import { SettingsPageSkeleton } from "@/components/settings/settings-page"
import { ModelsPage } from "@/components/settings/sections"
import { Prefetch } from "@/trpc/server"

export const metadata: Metadata = { title: "Models · Settings" }

/** Each connected key's models load in the browser (providers can be slow). */
export default function Page() {
  return (
    <Suspense fallback={<SettingsPageSkeleton title="Models" />}>
      <Prefetch queries={[]}>
        <ModelsPage />
      </Prefetch>
    </Suspense>
  )
}
