import type { Metadata } from "next"

import { AppsPage } from "@/components/apps/apps-page"

export const metadata: Metadata = { title: "Apps · Makbots" }

export default function Page() {
  return <AppsPage />
}
