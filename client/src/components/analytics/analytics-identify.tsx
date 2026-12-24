"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import { identify } from "@/lib/analytics"
import { useTRPC } from "@/trpc/client"

/** Tells analytics who's using the app (by id only), once the user and their organisation are known. */
export function AnalyticsIdentify() {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  const me = useQuery(trpc.auth.me.queryOptions())
  const userId = me.data?.id
  React.useEffect(() => {
    if (!userId) return
    identify(userId, { id: organisation.id, name: organisation.name })
  }, [userId, organisation.id, organisation.name])
  return null
}
