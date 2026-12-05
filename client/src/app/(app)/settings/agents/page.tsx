import type { Metadata } from "next"

import { AgentsPage } from "@/components/settings/sections"

export const metadata: Metadata = { title: "Agents · Settings" }

export default function Page() {
  return <AgentsPage />
}
