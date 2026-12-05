"use client"

import { useQuery } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import { modelName } from "@/lib/agents"
import type { AiProvider, ProviderModelList } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/**
 * The models each connected provider offers the active organisation's keys,
 * asked live (trpc.settings.models). Not suspended: providers can take a few
 * seconds, so pickers show "Loading models…" meanwhile.
 */
export function useProviderModels() {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  return useQuery({
    ...trpc.settings.models.queryOptions({ organisationId: organisation.id }),
    staleTime: 5 * 60_000,
  })
}

/** The provider's display name for a model, else a readable form of its id. */
export function labelFor(lists: ProviderModelList[] | undefined, provider: AiProvider | null, id: string | null): string {
  if (!provider || !id) return "None chosen"
  return lists?.find((l) => l.provider === provider)?.models.find((m) => m.id === id)?.name ?? modelName(id)
}
