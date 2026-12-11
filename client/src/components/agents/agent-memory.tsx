"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

import { useAgent } from "@/components/agents/use-workspace"
import { AIMemory, type AIMemoryNote } from "@/components/kokonutui/ai-memory"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { editNote, forgetNote, memoryNotes, restoreNote } from "@/lib/memory-notes"
import { useTRPC } from "@/trpc/client"

/** How long a forgotten note can come back, and how long a new one stays tinted (ms). */
const UNDO_FOR = 5000
const FRESH_FOR = 2400

/**
 * An agent's memory beside its chat: what it keeps between conversations
 * (Agent.memory). Admins edit or forget notes (agents.update); members read.
 */
export function AgentMemory({ agentId, onClose }: { agentId: string; onClose?: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agent, workspace } = useAgent(agentId)
  const canEdit = workspace.role === "ADMIN"
  const ids = { organisationId: workspace.organisation.id, agentId: agent.id }

  const notes: AIMemoryNote[] = memoryNotes(agent.memory).map((n) => ({
    id: String(n.line),
    text: n.text,
    group: n.group,
  }))

  // Notes that weren't there a moment ago (saved from a chat): tinted for a while.
  const [fresh, setFresh] = React.useState<Set<string>>(() => new Set())
  const seen = React.useRef<Set<string> | null>(null)
  React.useEffect(() => {
    const texts = new Set(memoryNotes(agent.memory).map((n) => n.text))
    const before = seen.current
    seen.current = texts
    if (!before) return
    const added = memoryNotes(agent.memory).filter((n) => !before.has(n.text))
    if (!added.length) return
    setFresh(new Set(added.map((n) => String(n.line))))
    const id = setTimeout(() => setFresh(new Set()), FRESH_FOR)
    return () => clearTimeout(id)
  }, [agent.memory])

  const [undo, setUndo] = React.useState<{ line: number; removed: string; text: string } | null>(null)
  React.useEffect(() => {
    if (!undo) return
    const id = setTimeout(() => setUndo(null), UNDO_FOR)
    return () => clearTimeout(id)
  }, [undo])

  const update = useMutation(
    trpc.agents.update.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.workspace.get.queryFilter()),
      onError: (e) => toast.add({ title: "Couldn't change the memory", description: errorInfo(e).message, type: "error" }),
    }),
  )
  const save = (memory: string, then?: () => void) => update.mutate({ ...ids, memory }, { onSuccess: then })

  // Your own changes aren't news.
  const quietly = (memory: string) => {
    seen.current = new Set(memoryNotes(memory).map((n) => n.text))
  }

  return (
    <AIMemory
      title={`${displayName(agent.name)}'s memory`}
      notes={notes}
      fresh={fresh}
      busy={update.isPending}
      onClose={onClose}
      forgotten={undo?.text}
      footnote={canEdit ? undefined : "Only admins can change what's remembered."}
      onEdit={
        canEdit
          ? (note, text) => {
              const memory = editNote(agent.memory, Number(note.id), text)
              quietly(memory)
              save(memory)
            }
          : undefined
      }
      onForget={
        canEdit
          ? (note) => {
              const line = Number(note.id)
              const { memory, removed } = forgetNote(agent.memory, line)
              quietly(memory)
              save(memory, () => setUndo({ line, removed, text: note.text }))
            }
          : undefined
      }
      onUndo={
        undo
          ? () => {
              const memory = restoreNote(agent.memory, undo.line, undo.removed)
              quietly(memory)
              save(memory, () => setUndo(null))
            }
          : undefined
      }
    />
  )
}
