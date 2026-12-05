import { Suspense } from "react"
import type { Metadata } from "next"

import { MembersPage } from "@/components/settings/sections"
import { SettingsPageSkeleton } from "@/components/settings/settings-page"
import { Prefetch, trpc } from "@/trpc/server"

export const metadata: Metadata = { title: "Members · Settings" }

export default function Page() {
  return (
    <Suspense fallback={<SettingsPageSkeleton title="Members" />}>
      <Prefetch queries={[trpc.auth.me.queryOptions()]}>
        <MembersPage />
      </Prefetch>
    </Suspense>
  )
}
