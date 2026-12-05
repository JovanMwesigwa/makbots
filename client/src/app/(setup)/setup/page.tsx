import { Suspense } from "react"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { connection } from "next/server"

import { SetupFlow } from "@/components/setup/setup-flow"
import { loadMe, loadWorkspace, setupStep } from "@/server/workspace"
import { Prefetch, trpc } from "@/trpc/server"

export const metadata: Metadata = { title: "Set up · Makbots" }

/**
 * After sign-up: connect your AI, choose its model, meet the team, create
 * the wallet. Picks up at the step the account is on (saved as it goes).
 */
export default function SetupPage() {
  return (
    <Suspense fallback={null}>
      <Setup />
    </Suspense>
  )
}

async function Setup() {
  await connection()
  const [workspace, me] = await Promise.all([loadWorkspace(), loadMe()])
  if (!workspace) redirect("/onboarding")
  const step = setupStep(workspace, me)
  if (!step) redirect("/")
  return (
    <Prefetch queries={[trpc.ai.providers.queryOptions(), trpc.integrations.list.queryOptions()]}>
      <SetupFlow initial={step} />
    </Prefetch>
  )
}
