"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRealtime } from "inngest/react"

import { useWorkspace } from "@/components/agents/use-workspace"
import type { AgentActivity } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** The saved statuses are read again this often: rarely while live updates flow, more when they don't. */
const POLL_MS = { live: 60_000, offline: 15_000 }

type ActivityEvent = AgentActivity & { organisationId: string }

/**
 * What each agent of the workspace is up to for you (working, needs you,
 * done, ready), live: read once, then kept current over Inngest Realtime
 * (`activity:<your id>`), each update one agent's whole status. On every
 * (re)connect it reads them again, since Realtime doesn't replay.
 */
export function useAgentActivity(): Map<string, AgentActivity> {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const organisationId = organisation.id
  const me = useQuery(trpc.auth.me.queryOptions())
  const listOptions = trpc.activity.list.queryOptions({ organisationId })

  const tokens = useMutation(trpc.activity.realtimeToken.mutationOptions())
  const live = useRealtime({
    channel: me.data ? `activity:${me.data.id}` : undefined,
    topics: ["agent"] as const,
    token: async () => {
      const { key, apiBaseUrl } = await tokens.mutateAsync({ organisationId })
      void queryClient.invalidateQueries({ queryKey: listOptions.queryKey })
      return { key, apiBaseUrl }
    },
    enabled: Boolean(me.data),
    key: `${me.data?.id}:${organisationId}`,
    autoCloseOnTerminal: false,
    historyLimit: 20,
  })
  const connected = live.connectionStatus === "open"

  const list = useQuery({ ...listOptions, refetchInterval: connected ? POLL_MS.live : POLL_MS.offline })

  // Each update replaces that agent's status.
  const delta = live.messages.delta
  const applied = React.useRef(delta)
  React.useEffect(() => {
    // Once per batch: the query key is a new array each render.
    if (applied.current === delta) return
    applied.current = delta
    const events = delta
      .map((m) => m.data as ActivityEvent | undefined)
      .filter((e): e is ActivityEvent => !!e && e.organisationId === organisationId)
    if (events.length === 0) return
    queryClient.setQueryData(listOptions.queryKey, (old: AgentActivity[] | undefined) => {
      const next = [...(old ?? [])]
      for (const activity of events) {
        const i = next.findIndex((a) => a.agentId === activity.agentId)
        if (i === -1) next.push(activity)
        else next[i] = activity
      }
      return next
    })
  }, [delta, organisationId, queryClient, listOptions.queryKey])

  return React.useMemo(() => new Map((list.data ?? []).map((a) => [a.agentId, a])), [list.data])
}
