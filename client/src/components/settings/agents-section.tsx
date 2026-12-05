"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, SearchIcon, Trash2Icon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { AgentAppsAccess } from "@/components/apps/agent-access"
import {
  changesFrom,
  draftErrors,
  draftFrom,
  LIMITS,
  LongText,
  ModelSelect,
  type Draft,
} from "@/components/agents/agent-profile"
import { effectiveModel, useWorkspace } from "@/components/agents/use-workspace"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/**
 * Every agent of the organisation, one row each: open a row to change the
 * agent's settings, or delete it. One open at a time, like the providers in
 * onboarding. Members see the settings read-only.
 */
export function AgentsSection() {
  const { agents, organisation, role } = useWorkspace()
  const canManage = role === "ADMIN"
  const [open, setOpen] = React.useState<string[]>([])
  const [query, setQuery] = React.useState("")
  const q = query.trim().toLowerCase()
  const shown = q ? agents.filter((a) => `${a.name} ${a.role}`.toLowerCase().includes(q)) : agents

  return (
    <div className="flex flex-col">
      {!canManage && (
        <p className="mb-4 t-side text-g-3">Only admins of {organisation.name} can change or delete agents.</p>
      )}
      <InputGroup className="h-10">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
          aria-label="Search agents"
        />
      </InputGroup>

      <Accordion multiple={false} value={open} onValueChange={(value) => setOpen(value as string[])} className="mt-3 -mx-2 w-auto">
        {shown.map((agent) => (
          <AgentRow key={agent.id} agent={agent} canManage={canManage} onDone={() => setOpen([])} />
        ))}
      </Accordion>
      {agents.length === 0 && <p className="py-8 text-center t-side text-g-3">No agents yet.</p>}
      {agents.length > 0 && shown.length === 0 && (
        <p className="py-8 text-center t-side text-g-3">No agent matches “{query}”.</p>
      )}
    </div>
  )
}

/** One agent: who it is and what it runs on; open it to change its settings or delete it. */
function AgentRow({ agent, canManage, onDone }: { agent: Agent; canManage: boolean; onDone: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const workspace = useWorkspace()
  const saved = React.useMemo(() => draftFrom(agent), [agent])
  const [draft, setDraft] = React.useState<Draft>(saved)
  const name = displayName(agent.name)
  const model = effectiveModel(agent, workspace)
  const ids = { organisationId: agent.organisationId, agentId: agent.id }
  const refresh = () => queryClient.invalidateQueries(trpc.workspace.get.queryFilter())

  const update = useMutation(
    trpc.agents.update.mutationOptions({
      onSuccess: async (updated) => {
        await refresh()
        setDraft(draftFrom(updated))
        toast.add({ title: `${displayName(updated.name)} saved`, type: "success" })
      },
    }),
  )
  const remove = useMutation(
    trpc.agents.delete.mutationOptions({
      onSuccess: async () => {
        onDone()
        await refresh()
        toast.add({ title: `${name} deleted`, type: "success" })
      },
      onError: (error) => toast.add({ title: `Couldn't delete ${name}`, description: errorInfo(error).message, type: "error" }),
    }),
  )

  const errors = draftErrors(draft, update.error)
  const invalid = Object.values(errors).some(Boolean)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    update.reset()
    setDraft((d) => ({ ...d, [key]: value }))
  }
  const field = (key: string) => `agent-${agent.id}-${key}`

  function save() {
    if (!dirty || invalid) return
    update.mutate({ ...ids, ...changesFrom(saved, draft) })
  }

  return (
    <AccordionItem value={agent.id} className="border-border/60">
      <AccordionTrigger className="items-center gap-3.5 rounded-lg px-2 py-3 hover:bg-secondary/60 hover:no-underline">
        <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-10" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate t-label text-g-1 capitalize">{name}</span>
          <span className="truncate t-meta font-normal text-g-3">{agent.role}</span>
        </span>
        <span className="hidden shrink-0 flex-col items-end gap-0.5 t-meta font-normal text-g-3 sm:flex">
          <span className="max-w-56 truncate text-g-2">{model ?? "No model set"}</span>
          {!agent.model && model && <span>Default model</span>}
        </span>
      </AccordionTrigger>
      <AccordionContent className="px-2 pt-1 pb-6">
        <div className="flex flex-col gap-5 sm:pl-[3.375rem]">
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.name ? true : undefined}>
              <FieldLabel htmlFor={field("name")}>Name</FieldLabel>
              <Input id={field("name")} value={draft.name} disabled={!canManage} onChange={(e) => set("name", e.target.value)} aria-invalid={!!errors.name} />
              <FieldError>{errors.name}</FieldError>
            </Field>
            <Field data-invalid={errors.role ? true : undefined}>
              <FieldLabel htmlFor={field("role")}>Role</FieldLabel>
              <Input id={field("role")} value={draft.role} disabled={!canManage} onChange={(e) => set("role", e.target.value)} aria-invalid={!!errors.role} />
              <FieldError>{errors.role}</FieldError>
            </Field>
          </FieldGroup>

          <Field>
            <FieldLabel>Model</FieldLabel>
            <ModelSelect
              value={draft.model}
              defaultProvider={workspace.settings.defaultAiProvider}
              defaultModel={workspace.settings.defaultModel}
              disabled={!canManage}
              onChange={(v) => set("model", v)}
            />
          </Field>

          <div className="flex flex-col gap-2">
            <span className="t-label text-g-1">Instructions</span>
            <LongText
              id={field("instructions")}
              label="Instructions"
              value={draft.instructions}
              max={LIMITS.instructions}
              error={errors.instructions}
              rows={6}
              disabled={!canManage}
              onChange={(v) => set("instructions", v)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="t-label text-g-1">Memory</span>
            <LongText
              id={field("memory")}
              label="Memory"
              value={draft.memory}
              max={LIMITS.memory}
              error={errors.memory}
              rows={3}
              placeholder="Nothing remembered yet."
              disabled={!canManage}
              onChange={(v) => set("memory", v)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="flex flex-col gap-0.5">
              <span className="t-label text-g-1">Access to your apps</span>
              <span className="t-meta text-g-3">
                What {name} may do with your connected accounts when working for you. Each person chooses for their own.
              </span>
            </span>
            <AgentAppsAccess agentId={agent.id} />
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
            {canManage && (
              <AlertDialog>
                <AlertDialogTrigger render={<Button type="button" variant="destructive" disabled={remove.isPending} />}>
                  {remove.isPending ? <Spinner data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
                  Delete {name}
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {name}&apos;s settings, memory and every conversation with {name} are deleted, for everyone in{" "}
                      {workspace.organisation.name}. This can&apos;t be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep {name}</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => remove.mutate(ids)}>
                      Delete {name}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <Button variant="ghost" nativeButton={false} render={<Link href={`/agents/${agent.id}/details`} />}>
              Full profile
              <ArrowUpRightIcon data-icon="inline-end" />
            </Button>
            {canManage && (
              <span className="ml-auto flex gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!dirty || update.isPending}
                  onClick={() => {
                    update.reset()
                    setDraft(saved)
                  }}
                >
                  Discard
                </Button>
                <Button type="button" disabled={!dirty || invalid || update.isPending} onClick={save}>
                  {update.isPending && <Spinner data-icon="inline-start" />}
                  {update.isPending ? "Saving…" : "Save changes"}
                </Button>
              </span>
            )}
          </div>
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}
