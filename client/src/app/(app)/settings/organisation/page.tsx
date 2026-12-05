import { Suspense } from "react"
import type { Metadata } from "next"

import { OrganisationPage } from "@/components/settings/sections"
import { SettingsPageSkeleton } from "@/components/settings/settings-page"
import { Prefetch, trpc } from "@/trpc/server"

export const metadata: Metadata = { title: "Organisation · Settings" }

export default function Page() {
  return (
    <Suspense fallback={<SettingsPageSkeleton title="Organisation" />}>
      <Prefetch queries={[trpc.auth.me.queryOptions()]}>
        <OrganisationPage />
      </Prefetch>
    </Suspense>
  )
}
