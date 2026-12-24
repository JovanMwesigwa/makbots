"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowRightIcon, PencilIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { TypingText } from "@/components/setup/typing-text"
import { Button } from "@/components/ui/button"
import { Field, FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** How fast mak's introduction types, in letters a second: brisk, still readable. */
const TYPING_SPEED = 100

/**
 * Meet the team: the lead agent (mak) springs in and says hello, its role,
 * and what it does (typed out), then the agents it works with. Admins can
 * change what any of them does, right here.
 */
export function MeetTeamStep({ onContinue }: { onContinue: () => void }) {
  const { agents, role } = useWorkspace()
  const [lead, ...team] = agents
  const [typed, setTyped] = React.useState(false)
  const canEdit = role === "ADMIN"
  const intro = useAnimation("intro", { delay: 150 })
  const float = useAnimation("float", { delay: 1300 })
  const hello = useAnimation("rise", { delay: 700 })

  if (!lead) return null
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col items-center gap-5 text-center">
        <div className="relative flex size-36 items-center justify-center" {...float}>
          <span aria-hidden="true" className="intro-halo absolute inset-0 rounded-full" />
          <span className="relative" {...intro}>
            <AgentAvatar name={lead.name} avatar={lead.avatar} className="size-28" />
          </span>
        </div>
        <div className="flex flex-col gap-1.5" {...hello}>
          <h1 className="t-display-sm text-g-1">Hi, I&apos;m {displayName(lead.name)}</h1>
          <p className="t-side text-g-3">Your {lead.role.toLowerCase()}</p>
        </div>
        <Describe agent={lead} canEdit={canEdit} align="center">
          <TypingText
            text={lead.instructions}
            delay={1300}
            speed={TYPING_SPEED}
            once={`intro:${lead.id}`}
            onDone={() => setTyped(true)}
            className="max-w-xl whitespace-pre-line t-side text-g-2"
          />
        </Describe>
      </section>

      {team.length > 0 && (
        <section className={typed ? "flex flex-col gap-3" : "invisible flex flex-col gap-3"} aria-labelledby="team-title">
          <div className="flex flex-col gap-1">
            <h2 id="team-title" className="t-label text-g-1">
              Your team
            </h2>
            <p className="t-side text-g-3">
              {displayName(lead.name)} works with them.{canEdit && " Change what any of them does, now or later."}
            </p>
          </div>
          <ul className="-mx-2 flex flex-col">
            {team.map((agent, index) => (
              <TeamRow key={agent.id} agent={agent} index={index} shown={typed} canEdit={canEdit} />
            ))}
          </ul>
        </section>
      )}

      <div className="sticky bottom-0 -mx-5 mt-auto flex justify-end px-5 py-4 sm:-mx-8 sm:px-8">
        <Button size="lg" className="h-10 px-6" onClick={onContinue}>
          Continue
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </div>
  )
}

/** One of the team, rising in once mak has said its piece. */
function TeamRow({ agent, index, shown, canEdit }: { agent: Agent; index: number; shown: boolean; canEdit: boolean }) {
  const rise = useAnimation("rise", { index, delay: 80, disabled: !shown })
  return (
    <li className="flex gap-3.5 border-border/60 px-2 py-3.5 not-last:border-b" {...rise}>
      <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-10" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-baseline gap-2">
          <span className="t-label text-g-1">{displayName(agent.name)}</span>
          <span className="truncate t-meta text-g-3">{agent.role}</span>
        </span>
        <Describe agent={agent} canEdit={canEdit}>
          <span className="line-clamp-2 t-meta text-g-3">{agent.instructions}</span>
        </Describe>
      </div>
    </li>
  )
}

/**
 * What an agent does, and for admins an Edit that turns it into a box to
 * rewrite it (saved to the agent's instructions).
 */
function Describe({
  agent,
  canEdit,
  align = "start",
  children,
}: {
  agent: Agent
  canEdit: boolean
  align?: "start" | "center"
  children: React.ReactNode
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const [editing, setEditing] = React.useState(false)
  const [text, setText] = React.useState(agent.instructions)
  const save = useMutation(
    trpc.agents.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.workspace.get.queryFilter())
        setEditing(false)
      },
    }),
  )
  const empty = !text.trim()
  const error = save.error ? errorInfo(save.error) : null

  if (!editing) {
    return (
      <div className={align === "center" ? "flex flex-col items-center gap-2" : "flex flex-col items-start gap-1"}>
        {children}
        {canEdit && (
          <Button
            variant="ghost"
            size="sm"
            className="-mx-2 text-g-3"
            onClick={() => {
              setText(agent.instructions)
              save.reset()
              setEditing(true)
            }}
          >
            <PencilIcon data-icon="inline-start" />
            Edit
          </Button>
        )}
      </div>
    )
  }
  return (
    <form
      className="flex w-full flex-col gap-2 text-left"
      onSubmit={(event) => {
        event.preventDefault()
        if (empty) return
        save.mutate({ organisationId: organisation.id, agentId: agent.id, instructions: text.trim() })
      }}
    >
      <Field data-invalid={error || empty ? true : undefined}>
        <Textarea
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            save.reset()
          }}
          aria-label={`What ${displayName(agent.name)} does`}
          aria-invalid={!!error || empty}
          className="max-h-72 t-side"
          autoFocus
        />
        <FieldError>{empty ? "Say what it does." : (error?.fieldErrors.instructions?.[0] ?? error?.message)}</FieldError>
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending || empty}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </div>
    </form>
  )
}
