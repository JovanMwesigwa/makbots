import { Suspense, type CSSProperties } from "react"
import { cookies } from "next/headers"
import { connection } from "next/server"

import { AppShellSkeleton } from "@/components/agents/app-shell-skeleton"
import { AppSidebar } from "@/components/agents/app-sidebar"
import { LocalSync } from "@/components/agents/local-sync"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { requireWorkspace } from "@/server/workspace"
import { HydrateClient } from "@/trpc/server"

/**
 * App shell for every signed-in page (agents, settings). Loads the
 * workspace (organisation + agents) on the server and hands it to the
 * sidebar and pages through the query cache.
 *
 * Widths: 320px expanded; collapsed it is a rail of 60px avatar rows inside
 * the panel padding (see globals.css, "collapsed sidebar").
 */
const SIDEBAR_SIZES = {
  "--sidebar-width": "20rem",
  "--sidebar-width-icon": "90px",
} as CSSProperties

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<AppShellSkeleton />}>
      <WorkspaceShell>{children}</WorkspaceShell>
    </Suspense>
  )
}

async function WorkspaceShell({ children }: { children: React.ReactNode }) {
  await connection()
  await requireWorkspace()
  // Collapsed or not, as it was left (the sidebar keeps it in a cookie).
  const sidebar = (await cookies()).get("sidebar_state")?.value
  return (
    <HydrateClient>
      <SidebarProvider style={SIDEBAR_SIZES} defaultOpen={sidebar !== "false"}>
        <LocalSync />
        <AppSidebar />
        <SidebarInset>{children}</SidebarInset>
      </SidebarProvider>
    </HydrateClient>
  )
}
