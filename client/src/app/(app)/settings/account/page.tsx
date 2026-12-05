import { Suspense } from "react"
import type { Metadata } from "next"

import { AccountPage } from "@/components/settings/sections"
import { SettingsPageSkeleton } from "@/components/settings/settings-page"
import { Prefetch, trpc } from "@/trpc/server"

export const metadata: Metadata = { title: "Account · Settings" }

export default function Page() {
  return (
    <Suspense fallback={<SettingsPageSkeleton title="Account" />}>
      <Prefetch queries={[trpc.auth.me.queryOptions()]}>
        <AccountPage />
      </Prefetch>
    </Suspense>
  )
}
