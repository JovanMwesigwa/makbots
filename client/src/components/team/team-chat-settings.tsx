"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowLeftIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { useWorkspace } from "@/components/agents/use-workspace"
import { useTeamChat } from "@/components/team/use-team-chat"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { TeamChat } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** Same limit as the backend's DTO. */
const NAME_MAX = 60

/** The team chat's settings: its name, and which agents are in it. */
export function TeamChatSettings() {
  const { chat, query } = useTeamChat()
  if (query.isPending) return <ConversationSkeleton />
  if (!chat) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center t-side text-g-3">
        Hire an agent to start a team chat.
      </div>
    )
  }
  return <SettingsForm chat={chat} />
}

function SettingsForm({ chat }: { chat: TeamChat }) {
  const trpc = useTRPC()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { organisation, agents } = useWorkspace()
  const fade = useAnimation("fade")
  const [name, setName] = React.useState(chat.name)
  const [picked, setPicked] = React.useState(() => new Set(chat.agentIds))

  const save = useMutation(
    trpc.teamChat.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.teamChat.get.queryFilter())
        router.push("/team")
      },
      onError: (error) =>
        toast.add({ title: "Couldn't save the chat", description: errorInfo(error).message, type: "error" }),
    }),
  )

  const trimmed = name.trim()
  // Who'd answer what names no one: the first member, in the agents' order.
  const lead = agents.find((a) => picked.has(a.id))
  const nameError = !trimmed ? "Give the chat a name." : trimmed.length > NAME_MAX ? "Keep the name under 60 characters." : null
  const changed =
    trimmed !== chat.name || picked.size !== chat.agentIds.length || chat.agentIds.some((id) => !picked.has(id))
  const invalid = !!nameError || picked.size === 0

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!changed || invalid) return
    save.mutate({
      organisationId: organisation.id,
      ...(trimmed !== chat.name && { name: trimmed }),
      agentIds: agents.filter((a) => picked.has(a.id)).map((a) => a.id),
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <form onSubmit={submit} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8 px-4 pt-4 pb-32 md:px-8 md:pt-6">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <SidebarTrigger className="md:hidden" />
              <Button variant="ghost" size="sm" className="-mx-2" nativeButton={false} render={<Link href="/team" />}>
                <ArrowLeftIcon data-icon="inline-start" />
                Back
              </Button>
            </div>
            <h1 className="t-title text-g-1">{chat.name}: members</h1>
          </div>

          <Field data-invalid={nameError ? true : undefined}>
            <FieldLabel htmlFor="team-chat-name">Name</FieldLabel>
            <Input
              id="team-chat-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={NAME_MAX + 10}
              aria-invalid={!!nameError}
            />
            <FieldError>{nameError}</FieldError>
          </Field>

          <section className="flex flex-col gap-3" aria-labelledby="team-chat-members">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="team-chat-members" className="t-label text-g-1">
                Members
              </h2>
              <span className="t-meta text-g-3 tabular-nums">
                {picked.size} of {agents.length}
              </span>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {agents.map((agent) => {
                const on = picked.has(agent.id)
                return (
                  <li key={agent.id}>
                    <label
                      data-checked={on || undefined}
                      className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/60 px-3 py-2.5 transition-colors hover:bg-accent data-checked:border-primary/40 data-checked:bg-primary/5"
                    >
                      <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-9" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate t-label text-g-1">{displayName(agent.name)}</span>
                        <span className="truncate t-meta text-g-3">{agent.role}</span>
                      </span>
                      <Checkbox checked={on} onCheckedChange={(checked) => toggle(agent.id, checked)} />
                    </label>
                  </li>
                )
              })}
            </ul>
            <p className="t-meta text-g-3">
              {lead
                ? `Messages that name no one go to ${displayName(lead.name)}, the team lead.`
                : "Keep at least one agent in the chat."}
            </p>
          </section>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" nativeButton={false} render={<Link href="/team" />}>
              Cancel
            </Button>
            <Button type="submit" disabled={!changed || invalid || save.isPending}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Save
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}
