"use client"

import { useSuspenseQuery } from "@tanstack/react-query"
import { notFound } from "next/navigation"

import type { Agent, Workspace } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/**
 * The signed-in user's workspace (organisation, role, agents, settings).
 * The (app) layout loads it on the server and guarantees there is one.
 */
export function useWorkspace(): Workspace {
  const trpc = useTRPC()
  const { data } = useSuspenseQuery(trpc.workspace.get.queryOptions())
  if (!data) notFound()
  return data
}

/** One agent of the workspace; the 404 page if it isn't there. */
export function useAgent(agentId: string): { agent: Agent; workspace: Workspace } {
  const workspace = useWorkspace()
  const agent = workspace.agents.find((a) => a.id === agentId)
  if (!agent) notFound()
  return { agent, workspace }
}

/** The model an agent actually runs on: its own, or the organisation default. */
export function effectiveModel(agent: Agent, workspace: Workspace): string | null {
  return agent.model ?? workspace.settings.defaultModel
}
