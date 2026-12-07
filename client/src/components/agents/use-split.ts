"use client"

import { useWorkspace } from "@/components/agents/use-workspace"
import { useSessionStore } from "@/stores/session-store"

/** The team chat, as a chat split view can open: the rest are agents' ids. */
export const TEAM = "team"

/** Split view is shown from this width up (md); below it, one chat. */
export const SPLIT_MEDIA = "(min-width: 768px)"

/** The chat a page shows: an agent's id, or TEAM. None off a chat's page. */
export function chatOfPath(pathname: string): string | null {
  if (pathname === "/team") return TEAM
  return /^\/agents\/([^/]+)$/.exec(pathname)?.[1] ?? null
}

/** The chat beside the page's in split view: none when it's off, or it's the same chat. */
export function useSplitSide(main: string | null): string | null {
  const workspace = useWorkspace()
  const split = useSessionStore((s) => s.splitChat)
  if (!main || !split || split === main) return null
  return split === TEAM || workspace.agents.some((a) => a.id === split) ? split : null
}
