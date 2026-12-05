import type { Metadata } from "next"

import { SpendingPage } from "@/components/settings/sections"

export const metadata: Metadata = { title: "Spending · Settings" }

export default function Page() {
  return <SpendingPage />
}
