"use client"

import { useQuery } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import type { Agent, TeamChat } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** How often the sidebar checks the group chats for an unread reply. */
const UNREAD_EVERY_MS = 30_000

/** The user's group chats in the organisation, oldest first (the first made the first time they're asked for). */
export function useTeamChats() {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  const query = useQuery({
    ...trpc.teamChat.list.queryOptions({ organisationId: organisation.id }),
    refetchInterval: UNREAD_EVERY_MS,
  })
  return { chats: query.data ?? [], query }
}

/** A group chat's members as agents, in the agents' order. */
export const membersOf = (chat: TeamChat, agents: Agent[]) => agents.filter((a) => chat.agentIds.includes(a.id))

/** One of them, its members, and its lead (null while loading, or if it's gone). */
export function useTeamChat(teamChatId: string) {
  const { agents } = useWorkspace()
  const { chats, query } = useTeamChats()
  const chat = chats.find((c) => c.id === teamChatId) ?? null
  const members: Agent[] = chat ? membersOf(chat, agents) : []
  const lead = agents.find((a) => a.id === chat?.leadId)
  return { chat, members, lead, query }
}
