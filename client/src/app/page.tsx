import { Suspense } from "react"
import { connection } from "next/server"
import { redirect } from "next/navigation"

import { AppShellSkeleton } from "@/components/agents/app-shell-skeleton"
import { requireWorkspace } from "@/server/workspace"

/** Home: the first agent (or onboarding / sign in, see requireWorkspace). */
export default function Home() {
  return (
    <Suspense fallback={<AppShellSkeleton />}>
      <GoHome />
    </Suspense>
  )
}

async function GoHome(): Promise<React.ReactNode> {
  await connection()
  const { agents } = await requireWorkspace()
  redirect(agents[0] ? `/agents/${agents[0].id}` : "/settings/organisation")
}
