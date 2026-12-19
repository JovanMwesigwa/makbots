"use client"

import { useWorkspace } from "@/components/agents/use-workspace"
import { useTeamChats } from "@/components/team/use-team-chat"
import { teamIdOf, teamKey } from "@/lib/team-key"
import { useSessionStore } from "@/stores/session-store"

/** Split view is shown from this width up (md); below it, one chat. */
export const SPLIT_MEDIA = "(min-width: 768px)"

/** The chat a page shows: an agent's id, or a group chat's key. None off a chat's page. */
export function chatOfPath(pathname: string): string | null {
  const team = /^\/team\/([0-9a-f-]{36})$/.exec(pathname)?.[1]
  if (team) return teamKey(team)
  return /^\/agents\/([^/]+)$/.exec(pathname)?.[1] ?? null
}

/** Whether a chat (an agent's id, or a group chat's key) is one the user has now. */
export function useChatExists() {
  const { agents } = useWorkspace()
  const { chats } = useTeamChats()
  return (chat: string | null | undefined) => {
    if (!chat) return false
    const team = teamIdOf(chat)
    return team ? chats.some((c) => c.id === team) : agents.some((a) => a.id === chat)
  }
}

/** The chat beside the page's in split view: none when it's off, or it's the same chat. */
export function useSplitSide(main: string | null): string | null {
  const exists = useChatExists()
  const split = useSessionStore((s) => s.splitChat)
  if (!main || !split || split === main) return null
  return exists(split) ? split : null
}
