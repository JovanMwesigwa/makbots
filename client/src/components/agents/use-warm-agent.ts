"use client"

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import { useTRPC } from "@/trpc/client"

/** At most this often per agent: hovering back and forth doesn't ask again. */
const WARM_EVERY_MS = 30_000

/**
 * Loads an agent's chat before it's opened (on hover or focus in the
 * sidebar): its conversations, then the one that opens first (the unread
 * one, else the latest), so opening it shows the thread at once. The open
 * chat reads the saved thread again when it connects, so a copy loaded
 * here is never shown stale for long.
 */
export function useWarmAgent() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const warmed = React.useRef(new Map<string, number>())

  return React.useCallback(
    (agentId: string) => {
      const last = warmed.current.get(agentId) ?? 0
      if (Date.now() - last < WARM_EVERY_MS) return
      warmed.current.set(agentId, Date.now())
      const ids = { organisationId: organisation.id, agentId }
      void (async () => {
        try {
          const list = await queryClient.fetchQuery(trpc.conversations.list.queryOptions(ids))
          const first = list.find((c) => c.unread) ?? list[0]
          if (first)
            await queryClient.prefetchQuery(trpc.conversations.get.queryOptions({ ...ids, conversationId: first.id }))
        } catch {
          // Only a head start: opening the chat loads it anyway.
        }
      })()
    },
    [queryClient, trpc, organisation.id],
  )
}
