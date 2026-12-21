import { Suspense } from "react"
import type { Metadata } from "next"

import { HireAgent } from "@/components/settings/hire-agent"

export const metadata: Metadata = { title: "Hire an agent · Settings" }

export default function Page() {
  return (
    <Suspense>
      <HireAgent />
    </Suspense>
  )
}
