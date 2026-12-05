"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckIcon, ChevronDownIcon, ShieldCheckIcon, ZapIcon } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { ApprovalMode } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const MODES: { value: ApprovalMode; title: string; short: string; description: (name: string) => string }[] = [
  {
    value: "ASK",
    title: "Ask",
    short: "Ask before acting",
    description: (name) => `${name} asks you before sending an email, changing your calendar or saving to memory.`,
  },
  {
    value: "ALWAYS_ALLOW",
    title: "Always allow",
    short: "Always allow",
    description: (name) => `${name} just does it, and the chat shows what was done.`,
  },
]

/**
 * Whether the agent asks the signed-in user before it acts, or just acts:
 * each person chooses for their own chats, and it saves as it's picked.
 * Sensitive actions (payments, access to apps) and ones the user has to
 * pick for (times, connecting an app) ask either way.
 */
export function AgentApprovals({ organisationId, agentId, agentName }: { organisationId: string; agentId: string; agentName: string }) {
  const { mode, loading, saving, set } = useApprovalMode(organisationId, agentId)
  const name = displayName(agentName)

  if (loading) return <Skeleton className="h-36 w-full rounded-lg" />

  return (
    <div className="flex flex-col gap-3">
      <RadioGroup
        value={mode}
        onValueChange={(value) => set(value as ApprovalMode)}
        disabled={saving}
        aria-label={`When ${name} acts for you`}
      >
        {MODES.map((m) => (
          <FieldLabel key={m.value} htmlFor={`approvals-${m.value}`}>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldTitle>{m.title}</FieldTitle>
                <FieldDescription>{m.description(name)}</FieldDescription>
              </FieldContent>
              <RadioGroupItem value={m.value} id={`approvals-${m.value}`} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      <p className="flex items-start gap-2 text-[12.5px] text-g-3">
        <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        Sensitive requests, like payments and transactions or access to your apps, always ask you first.
      </p>
    </div>
  )
}

/**
 * The signed-in user's setting for the agent: read, and saved as it's
 * picked (shown at once while it saves). The agent's page and the chat's
 * composer share it.
 */
export function useApprovalMode(organisationId: string, agentId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = { organisationId, agentId }
  const current = useQuery(trpc.agents.approvalMode.queryOptions(key))
  const mutation = useMutation(
    trpc.agents.setApprovalMode.mutationOptions({
      onSuccess: (saved) => queryClient.setQueryData(trpc.agents.approvalMode.queryKey(key), saved),
      onError: (error) => toast.add({ title: "Couldn't save that", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return {
    mode: mutation.isPending ? mutation.variables.mode : (current.data?.mode ?? "ASK"),
    loading: current.isPending,
    saving: mutation.isPending,
    set: (mode: ApprovalMode) => mutation.mutate({ ...key, mode }),
  }
}

/** "Ask" or "Always allow", small, for the chat's composer beside the model. */
export function ApprovalSwitch({ organisationId, agentId, agentName }: { organisationId: string; agentId: string; agentName: string }) {
  const { mode, loading, saving, set } = useApprovalMode(organisationId, agentId)
  if (loading) return null
  const always = mode === "ALWAYS_ALLOW"
  const Icon = always ? ZapIcon : ShieldCheckIcon
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            disabled={saving}
            aria-label={`${displayName(agentName)}'s approvals: ${always ? "Always allow" : "Ask"}. Change`}
            className={cn(
              "group flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-g-2 transition-colors duration-150",
              "outline-none hover:bg-foreground/5 hover:text-g-1 focus-visible:ring-2 focus-visible:ring-primary/50",
              "data-popup-open:bg-foreground/5 data-popup-open:text-g-1",
              always && "text-primary hover:text-primary",
            )}
          />
        }
      >
        <Icon aria-hidden="true" className="size-3.5" />
        <span className="hidden font-medium whitespace-nowrap sm:inline">{always ? "Always allow" : "Ask"}</span>
        <ChevronDownIcon aria-hidden="true" className="size-3 opacity-50 transition-transform duration-200 group-data-popup-open:rotate-180" />
      </DropdownMenuTrigger>
      {/* Opens upward: the composer sits at the bottom of the chat. */}
      <DropdownMenuContent align="start" side="top" sideOffset={8} className="w-52 rounded-xl p-1 shadow-lg">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[11px] font-normal">Approvals</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={mode} onValueChange={(next) => set(next as ApprovalMode)}>
            {MODES.map((m) => (
              <DropdownMenuRadioItem
                key={m.value}
                value={m.value}
                // Picked: the menu closes (radio items stay open by default).
                closeOnClick
                className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 [&>span:first-child]:hidden"
              >
                <span className="min-w-0 flex-1 text-xs">{m.short}</span>
                <CheckIcon aria-hidden="true" className={cn("size-3.5 shrink-0", m.value !== mode && "invisible")} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <p className="px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground">Sensitive actions always ask.</p>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
