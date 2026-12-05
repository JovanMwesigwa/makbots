"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowLeftIcon, MessageSquareIcon } from "lucide-react"

import { AgentApprovals } from "@/components/agents/agent-approvals"
import { AgentAvatar } from "@/components/agents/agent-avatar"
import { AgentAppsAccess } from "@/components/apps/agent-access"
import { useAgent } from "@/components/agents/use-workspace"
import { ModelPicker, splitModelValue, USE_DEFAULT } from "@/components/settings/model-picker"
import { labelFor, useProviderModels } from "@/components/settings/use-provider-models"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, AiProvider } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** Same limits as the backend's agent DTOs. */
export const LIMITS = { name: 50, role: 100, instructions: 20_000, memory: 50_000, tools: 50 }

export interface Draft {
  name: string
  role: string
  instructions: string
  memory: string
  tools: string[]
  /** "PROVIDER:model", or USE_DEFAULT. */
  model: string
}

export function draftFrom(agent: Agent): Draft {
  return {
    name: agent.name,
    role: agent.role,
    instructions: agent.instructions,
    memory: agent.memory,
    tools: agent.tools,
    model: agent.aiProvider && agent.model ? `${agent.aiProvider}:${agent.model}` : USE_DEFAULT,
  }
}

/** What's wrong with a draft: checked here as you type, then what the server said. */
export function draftErrors(draft: Draft, error: unknown) {
  const server = error ? errorInfo(error) : null
  return {
    name:
      (!draft.name.trim() ? "Give the agent a name." : draft.name.length > LIMITS.name ? `Keep it under ${LIMITS.name} characters.` : undefined) ??
      server?.fieldErrors.name?.[0] ??
      (server?.code === "CONFLICT" ? "Another agent already has this name." : undefined),
    role:
      (!draft.role.trim() ? "Say what the agent does." : draft.role.length > LIMITS.role ? `Keep it under ${LIMITS.role} characters.` : undefined) ??
      server?.fieldErrors.role?.[0],
    instructions:
      (draft.instructions.length > LIMITS.instructions ? `Keep it under ${LIMITS.instructions.toLocaleString()} characters.` : undefined) ??
      server?.fieldErrors.instructions?.[0],
    memory:
      (draft.memory.length > LIMITS.memory ? `Keep it under ${LIMITS.memory.toLocaleString()} characters.` : undefined) ??
      server?.fieldErrors.memory?.[0],
  }
}

/** Only what changed, as agents.update takes it. */
export function changesFrom(saved: Draft, draft: Draft) {
  const changes: { name?: string; role?: string; instructions?: string; memory?: string; tools?: string[]; aiProvider?: AiProvider | null; model?: string | null } = {}
  if (draft.name.trim() !== saved.name) changes.name = draft.name.trim()
  if (draft.role.trim() !== saved.role) changes.role = draft.role.trim()
  if (draft.instructions !== saved.instructions) changes.instructions = draft.instructions
  if (draft.memory !== saved.memory) changes.memory = draft.memory
  if (JSON.stringify(draft.tools) !== JSON.stringify(saved.tools)) changes.tools = draft.tools
  if (draft.model !== saved.model) {
    if (draft.model === USE_DEFAULT) Object.assign(changes, { aiProvider: null, model: null })
    else {
      const { provider, model } = splitModelValue(draft.model)
      Object.assign(changes, { aiProvider: provider, model })
    }
  }
  return changes
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

/**
 * An agent's full-screen profile: identity, instructions, memory, app access and
 * model, from the backend. Admins edit and save (agents.update →
 * PATCH /organisations/:id/agents/:agentId); members see it read-only.
 */
export function AgentProfile({ agentId }: { agentId: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agent, workspace } = useAgent(agentId)
  const canEdit = workspace.role === "ADMIN"
  const saved = React.useMemo(() => draftFrom(agent), [agent])
  const [draft, setDraft] = React.useState<Draft>(saved)
  const fade = useAnimation("fade")
  const hero = useAnimation("rise")
  const columns = useAnimation("rise", { delay: 60 })

  const update = useMutation(
    trpc.agents.update.mutationOptions({
      onSuccess: async (updated) => {
        await queryClient.invalidateQueries(trpc.workspace.get.queryFilter())
        setDraft(draftFrom(updated))
        toast.add({ title: `${displayName(updated.name)} saved`, type: "success" })
      },
    }),
  )
  const errors = draftErrors(draft, update.error)
  const invalid = Object.values(errors).some(Boolean)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    update.reset()
    setDraft((d) => ({ ...d, [key]: value }))
  }

  function save() {
    if (!dirty || invalid) return
    update.mutate({ organisationId: agent.organisationId, agentId: agent.id, ...changesFrom(saved, draft) })
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col" {...fade}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Hero: the sky band behind the character. */}
        <section className="sky-band px-4 pt-4 pb-6 md:px-8 md:pt-6">
          <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6">
            <div className="flex items-center gap-2">
              <SidebarTrigger className="md:hidden" />
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={`/agents/${agent.id}`} />}>
                <ArrowLeftIcon data-icon="inline-start" />
                Back to chat
              </Button>
            </div>
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end" {...hero}>
              <div className="relative w-fit">
                <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-20" />
                <span aria-hidden="true" className="avatar-floor absolute -bottom-2 left-1/2 h-3 w-16 -translate-x-1/2" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h1 className="t-title text-g-1">{displayName(agent.name)}</h1>
                <p className="t-side text-g-2">{agent.role}</p>
              </div>
              <Button nativeButton={false} render={<Link href={`/agents/${agent.id}`} />}>
                <MessageSquareIcon data-icon="inline-start" />
                Message {displayName(agent.name)}
              </Button>
            </div>
          </div>
        </section>

        <div
          className="mx-auto grid w-full max-w-[1100px] gap-6 px-4 pt-2 pb-32 md:px-8 lg:grid-cols-[minmax(0,1fr)_340px]"
          {...columns}
        >
          <div className="flex min-w-0 flex-col gap-6">
            {!canEdit && (
              <p className="t-side text-g-3">Only admins of {workspace.organisation.name} can change agents.</p>
            )}
            <Card>
              <CardHeader>
                <CardTitle>Identity</CardTitle>
                <CardDescription>How the agent shows up in chats and the sidebar.</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.name ? true : undefined}>
                    <FieldLabel htmlFor="agent-name">Name</FieldLabel>
                    <Input id="agent-name" value={draft.name} disabled={!canEdit} onChange={(e) => set("name", e.target.value)} aria-invalid={!!errors.name} />
                    <FieldError>{errors.name}</FieldError>
                  </Field>
                  <Field data-invalid={errors.role ? true : undefined}>
                    <FieldLabel htmlFor="agent-role">Role</FieldLabel>
                    <Input id="agent-role" value={draft.role} disabled={!canEdit} onChange={(e) => set("role", e.target.value)} aria-invalid={!!errors.role} />
                    <FieldError>{errors.role}</FieldError>
                  </Field>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Instructions</CardTitle>
                <CardDescription>The agent reads this before every task: what it does, when, and what it must never do.</CardDescription>
              </CardHeader>
              <CardContent>
                <LongText id="agent-instructions" label="Instructions" value={draft.instructions} max={LIMITS.instructions} error={errors.instructions} rows={9} disabled={!canEdit} onChange={(v) => set("instructions", v)} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Memory</CardTitle>
                <CardDescription>What {displayName(agent.name)} remembers between conversations.</CardDescription>
              </CardHeader>
              <CardContent>
                <LongText id="agent-memory" label="Memory" value={draft.memory} max={LIMITS.memory} error={errors.memory} rows={5} placeholder="Nothing remembered yet." disabled={!canEdit} onChange={(v) => set("memory", v)} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Access to your apps</CardTitle>
                <CardDescription>
                  What {displayName(agent.name)} may do with your connected accounts when working for you. Each person
                  chooses for their own.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <AgentAppsAccess agentId={agent.id} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Approvals</CardTitle>
                <CardDescription>Whether {displayName(agent.name)} asks you before acting. Each person chooses for their own.</CardDescription>
              </CardHeader>
              <CardContent>
                <AgentApprovals organisationId={agent.organisationId} agentId={agent.id} agentName={agent.name} />
              </CardContent>
            </Card>
          </div>

          <aside className="flex min-w-0 flex-col gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Model</CardTitle>
                <CardDescription>Follow the organisation default, or pick one for this agent.</CardDescription>
              </CardHeader>
              <CardContent>
                <ModelSelect
                  value={draft.model}
                  defaultProvider={workspace.settings.defaultAiProvider}
                  defaultModel={workspace.settings.defaultModel}
                  disabled={!canEdit}
                  onChange={(v) => set("model", v)}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Details</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Detail label="Organisation" value={workspace.organisation.name} />
                <Detail label="Created" value={formatDate(agent.createdAt)} />
                <Detail label="Last changed" value={formatDate(agent.updatedAt)} />
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>

      {canEdit && (
        <SaveBar
          visible={dirty}
          saving={update.isPending}
          invalid={invalid}
          onDiscard={() => {
            update.reset()
            setDraft(saved)
          }}
          onSave={save}
        />
      )}
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="t-side text-g-3">{label}</span>
      <span className="truncate text-right t-side text-g-1">{value}</span>
    </div>
  )
}

export function LongText({
  id,
  label,
  value,
  max,
  error,
  rows,
  placeholder,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: string
  max: number
  error?: string
  rows: number
  placeholder?: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id} className="sr-only">
        {label}
      </FieldLabel>
      <Textarea id={id} rows={rows} value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} className="t-read" />
      {error ? (
        <FieldError>{error}</FieldError>
      ) : (
        <FieldDescription className="text-right tabular-nums">
          {value.length.toLocaleString()} / {max.toLocaleString()}
        </FieldDescription>
      )}
    </Field>
  )
}

/**
 * The organisation default, or any model a connected provider's key can use
 * (trpc.settings.models, asked live), searchable.
 */
export function ModelSelect({
  value,
  defaultProvider,
  defaultModel,
  disabled,
  onChange,
}: {
  value: string
  defaultProvider: AiProvider | null
  defaultModel: string | null
  disabled: boolean
  onChange: (value: string) => void
}) {
  const { data: lists, isPending } = useProviderModels()
  const { provider, model } = value === USE_DEFAULT ? { provider: null, model: null } : splitModelValue(value)
  return (
    <ModelPicker
      aria-label="Model"
      value={value}
      onChange={onChange}
      lists={lists}
      loading={isPending}
      defaultOption={defaultModel ? `Default · ${labelFor(lists, defaultProvider, defaultModel)}` : "Default (none set yet)"}
      current={labelFor(lists, provider, model)}
      disabled={disabled}
    />
  )
}

/** Floating glass bar while there are unsaved changes. */
function SaveBar({
  visible,
  saving,
  invalid,
  onDiscard,
  onSave,
}: {
  visible: boolean
  saving: boolean
  invalid: boolean
  onDiscard: () => void
  onSave: () => void
}) {
  const pop = useAnimation("pop", { disabled: !visible })
  if (!visible) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-4 pb-5">
      <div role="status" className="glass-card pointer-events-auto flex items-center gap-3 rounded-full py-2 pr-2 pl-5 shadow-(--g-sh-composer)" {...pop}>
        <span className="t-label text-g-2">{invalid ? "Fix the highlighted fields to save" : "Unsaved changes"}</span>
        <Button variant="ghost" size="sm" onClick={onDiscard} disabled={saving}>
          Discard
        </Button>
        <Button size="sm" onClick={onSave} disabled={invalid || saving} className="rounded-full">
          {saving && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </div>
    </div>
  )
}
