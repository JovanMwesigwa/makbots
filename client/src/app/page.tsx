import { Suspense } from "react"
import { connection } from "next/server"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { AppShellSkeleton } from "@/components/agents/app-shell-skeleton"
import { BootScreen } from "@/components/boot-screen"
import { MobileBlock } from "@/components/mobile-block"
import { chatPath, LAST_CHAT_COOKIE } from "@/lib/last-chat"
import { requireWorkspace } from "@/server/workspace"

/**
 * Home: the chat the user was last in; else the group chat (the first,
 * made the first time); with no agents, setting up (or onboarding / sign
 * in, see requireWorkspace). The boot screen shows while it decides (the
 * skeleton once the app has booted).
 */
export default function Home() {
  return (
    <>
      <MobileBlock />
      <Suspense fallback={<BootScreen fallback={<AppShellSkeleton />} />}>
        <GoHome />
      </Suspense>
    </>
  )
}

async function GoHome(): Promise<React.ReactNode> {
  await connection()
  const { agents } = await requireWorkspace()
  if (!agents.length) redirect("/settings/organisation")
  const last = chatPath(decodeURIComponent((await cookies()).get(LAST_CHAT_COOKIE)?.value ?? ""))
  // An agent's chat only while it's still on the team (a group that's gone says so, and the cookie is cleared on delete).
  const live = last?.startsWith("/agents/") ? agents.some((a) => last === `/agents/${a.id}`) : !!last
  redirect(last && live ? last : "/team")
}
