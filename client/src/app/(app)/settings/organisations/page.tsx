import { Suspense } from "react"
import type { Metadata } from "next"

import { SettingsPageSkeleton } from "@/components/settings/settings-page"
import { OrganisationsPage } from "@/components/settings/sections"
import { Prefetch, trpc } from "@/trpc/server"

export const metadata: Metadata = { title: "Organisations · Settings" }

export default function Page() {
  return (
    <Suspense fallback={<SettingsPageSkeleton title="Organisations" />}>
      <Prefetch queries={[trpc.organisations.list.queryOptions()]}>
        <OrganisationsPage />
      </Prefetch>
    </Suspense>
  )
}
