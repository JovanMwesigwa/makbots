"use client"

import { useQuery } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import type { Agent } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** How often the sidebar checks the team chat for an unread reply. */
const UNREAD_EVERY_MS = 30_000

/**
 * The user's team chat in the organisation (made the first time it's
 * asked for), and its members as agents, in the agents' order.
 */
export function useTeamChat() {
  const trpc = useTRPC()
  const { organisation, agents } = useWorkspace()
  const query = useQuery({
    ...trpc.teamChat.get.queryOptions({ organisationId: organisation.id }),
    refetchInterval: UNREAD_EVERY_MS,
  })
  const chat = query.data ?? null
  const members: Agent[] = chat ? agents.filter((a) => chat.agentIds.includes(a.id)) : []
  const lead = agents.find((a) => a.id === chat?.leadId)
  return { chat, members, lead, query }
}
