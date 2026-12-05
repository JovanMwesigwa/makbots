import type { Metadata } from "next"

import { AppearancePage } from "@/components/settings/sections"

export const metadata: Metadata = { title: "Appearance · Settings" }

export default function Page() {
  return <AppearancePage />
}
