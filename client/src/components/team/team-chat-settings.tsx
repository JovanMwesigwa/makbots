"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowLeftIcon, PlusIcon, Trash2Icon } from "lucide-react"
import posthog from "posthog-js"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { useWorkspace } from "@/components/agents/use-workspace"
import { DeleteGroupDialog } from "@/components/team/delete-group"
import { useTeamChats } from "@/components/team/use-team-chat"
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
import { hireHref } from "@/lib/hire-return"
import type { TeamChat } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** Same limit as the backend's DTO. */
const NAME_MAX = 60

/** A group chat's settings (its name, and which agents are in it), or a new group's with no `teamChatId`. */
export function TeamChatSettings({ teamChatId }: { teamChatId?: string }) {
  const { chats, query } = useTeamChats()
  if (!teamChatId) return <SettingsForm chat={null} />
  if (query.isPending) return <ConversationSkeleton />
  const chat = chats.find((c) => c.id === teamChatId)
  if (!chat) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center t-side text-g-3">
        {chats.length ? "This group chat isn't here any more." : "Hire an agent to start a team chat."}
      </div>
    )
  }
  return <SettingsForm key={chat.id} chat={chat} />
}

function SettingsForm({ chat }: { chat: TeamChat | null }) {
  const trpc = useTRPC()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { organisation, agents } = useWorkspace()
  const fade = useAnimation("fade")
  const pathname = usePathname()
  // Back from hiring an agent: the name and members as they were left, and the one just hired.
  const params = useSearchParams()
  const [name, setName] = React.useState(() => params.get("name") ?? chat?.name ?? "")
  const [picked, setPicked] = React.useState(() => {
    const kept = params.get("picked")
    const ids = kept !== null ? kept.split(",").filter(Boolean) : (chat?.agentIds ?? [])
    const hired = params.get("hired")
    return new Set(hired ? [...ids, hired] : ids)
  })
  const [deleting, setDeleting] = React.useState(false)
  const back = chat ? `/team/${chat.id}` : "/team"

  const save = useMutation(
    trpc.teamChat.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.teamChat.list.queryFilter())
        router.push(back)
      },
      onError: (error) =>
        toast.add({ title: "Couldn't save the chat", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const create = useMutation(
    trpc.teamChat.create.mutationOptions({
      onSuccess: async (made) => {
        posthog.capture("group_chat_created", { team_chat_id: made.id, agent_count: made.agentIds.length })
        await queryClient.invalidateQueries(trpc.teamChat.list.queryFilter())
        router.push(`/team/${made.id}`)
      },
      onError: (error) =>
        toast.add({ title: "Couldn't create the group", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const pending = save.isPending || create.isPending

  const trimmed = name.trim()
  // Who'd answer what names no one: the first member, in the agents' order.
  const lead = agents.find((a) => picked.has(a.id))
  // A new group's empty name isn't an error yet: it just can't be created.
  const nameError =
    !trimmed && chat ? "Give the chat a name." : trimmed.length > NAME_MAX ? "Keep the name under 60 characters." : null
  const changed =
    !chat || trimmed !== chat.name || picked.size !== chat.agentIds.length || chat.agentIds.some((id) => !picked.has(id))
  const invalid = !!nameError || !trimmed || picked.size === 0

  // Hiring from here: the hire screen comes back to this page, with what's been changed so far.
  const hire = () => {
    const keep = new URLSearchParams({ name, picked: [...picked].join(",") })
    return hireHref(`${pathname}?${keep}`)
  }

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
    const agentIds = agents.filter((a) => picked.has(a.id)).map((a) => a.id)
    if (!chat) {
      create.mutate({ organisationId: organisation.id, name: trimmed, agentIds })
      return
    }
    save.mutate({
      organisationId: organisation.id,
      teamChatId: chat.id,
      ...(trimmed !== chat.name && { name: trimmed }),
      agentIds,
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <form onSubmit={submit} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8 px-4 pt-4 pb-32 md:px-8 md:pt-6">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <SidebarTrigger className="md:hidden" />
              <Button variant="ghost" size="sm" className="-mx-2" nativeButton={false} render={<Link href={back} />}>
                <ArrowLeftIcon data-icon="inline-start" />
                Back
              </Button>
            </div>
            <h1 className="t-title text-g-1">{chat ? `${chat.name}: members` : "Create a group"}</h1>
          </div>

          <Field data-invalid={nameError ? true : undefined}>
            <FieldLabel htmlFor="team-chat-name">Name</FieldLabel>
            <Input
              id="team-chat-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={chat ? undefined : "e.g. BTC desk"}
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
              <li>
                <Link
                  href={hire()}
                  className="flex h-full items-center gap-3 rounded-lg border border-dashed border-border px-3 py-2.5 text-g-2 transition-colors hover:border-primary/40 hover:bg-accent hover:text-g-1"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-(--g-accent-soft) text-(--g-accent-text)">
                    <PlusIcon className="size-4" aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate t-label text-g-1">Hire an agent</span>
                    <span className="truncate t-meta text-g-3">Then back here, to add them</span>
                  </span>
                </Link>
              </li>
            </ul>
            <p className="t-meta text-g-3">
              {lead
                ? `Messages that name no one go to ${displayName(lead.name)}, the team lead.`
                : chat
                  ? "Keep at least one agent in the chat."
                  : "Pick the agents in this group: the first one leads."}
            </p>
          </section>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" nativeButton={false} render={<Link href={back} />}>
              Cancel
            </Button>
            <Button type="submit" disabled={!changed || invalid || pending}>
              {pending && <Spinner data-icon="inline-start" />}
              {chat ? "Save" : "Create group"}
            </Button>
          </div>

          {chat && (
            <section
              className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-6"
              aria-labelledby="team-chat-delete"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <h2 id="team-chat-delete" className="t-label text-g-1">
                  Delete group
                </h2>
                <p className="t-meta text-g-3">Its messages and past trading sessions go with it. Your agents stay.</p>
              </div>
              <Button type="button" variant="destructive" onClick={() => setDeleting(true)}>
                <Trash2Icon data-icon="inline-start" />
                Delete group
              </Button>
            </section>
          )}
        </div>
      </form>
      <DeleteGroupDialog group={deleting ? chat : null} onClose={() => setDeleting(false)} />
    </div>
  )
}
