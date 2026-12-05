"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"

import { useAgent } from "@/components/agents/use-workspace"
import { AIModelSelector, type ModelGroup } from "@/components/kokonutui/ai-model-selector"
import { splitModelValue, USE_DEFAULT } from "@/components/settings/model-picker"
import { ProviderMark } from "@/components/settings/provider-icon"
import { labelFor, useProviderModels } from "@/components/settings/use-provider-models"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * The agent's model, switched from the chat: the organisation default or
 * any model a connected provider offers, saved on the agent as it's picked
 * (the same setting as on its page, so for everyone). Admins only; others
 * see which model it is.
 */
export function AgentModelSelector({ agentId }: { agentId: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agent, workspace } = useAgent(agentId)
  const { data: lists, isPending } = useProviderModels()
  const update = useMutation(
    trpc.agents.update.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.workspace.get.queryFilter()),
      onError: (error) => toast.add({ title: "Couldn't switch the model", description: errorInfo(error).message, type: "error" }),
    }),
  )

  const { defaultAiProvider, defaultModel } = workspace.settings
  const saved = agent.aiProvider && agent.model ? `${agent.aiProvider}:${agent.model}` : USE_DEFAULT
  // Shown as picked while it saves.
  const value =
    update.isPending && update.variables.model !== undefined
      ? update.variables.aiProvider && update.variables.model
        ? `${update.variables.aiProvider}:${update.variables.model}`
        : USE_DEFAULT
      : saved

  const groups: ModelGroup[] = [
    {
      models: [
        {
          id: USE_DEFAULT,
          name: defaultModel ? labelFor(lists, defaultAiProvider, defaultModel) : "Default",
          description: defaultModel ? "The organisation's default" : "No default set yet",
          icon: defaultAiProvider ? <ProviderMark provider={defaultAiProvider} /> : undefined,
        },
      ],
    },
    ...(lists ?? [])
      .filter((l) => l.models.length)
      .map((l) => ({
        label: l.name,
        models: l.models.map((m) => ({
          id: `${l.provider}:${m.id}`,
          name: m.name,
          icon: <ProviderMark provider={l.provider} />,
        })),
      })),
  ]
  // Its own model, even if its provider couldn't list models just now.
  if (agent.aiProvider && agent.model && !groups.some((g) => g.models.some((m) => m.id === saved)))
    groups.push({
      label: "Current",
      models: [
        {
          id: saved,
          name: labelFor(lists, agent.aiProvider, agent.model),
          icon: <ProviderMark provider={agent.aiProvider} />,
        },
      ],
    })

  return (
    <AIModelSelector
      groups={groups}
      value={value}
      loading={isPending}
      pending={update.isPending}
      disabled={workspace.role !== "ADMIN"}
      disabledReason={`Only admins can change ${displayName(agent.name)}'s model`}
      onChange={(id) => {
        const { provider, model } = id === USE_DEFAULT ? { provider: null, model: null } : splitModelValue(id)
        update.mutate({ organisationId: agent.organisationId, agentId: agent.id, aiProvider: provider, model })
      }}
    />
  )
}
