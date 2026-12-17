"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"
import { ArrowUpIcon, BlocksIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { SelectField } from "@/components/apps/playbook-controls"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/** Ideas to start from, one tap to fill in. */
const EXAMPLES = [
  "Every morning and evening, send me the best crypto and sports opportunities",
  "Trade BTC's trend on paper, $50 a trade",
  "When ETH falls 5% in a day, tell me",
  "Each Friday, look for value in Premier League odds",
]

/**
 * "Create playbook" in words: the user says what they want, and their agent
 * (Mak, unless they pick another) builds it in a new chat, offering a
 * ready-made one filled in or making one of their own, and asking what's
 * missing. The builder, step by step, stays one tap away.
 */
export function DescribePlaybookDialog({
  open,
  onClose,
  onBuild,
}: {
  open: boolean
  onClose: () => void
  /** Build it step by step instead. */
  onBuild: () => void
}) {
  const trpc = useTRPC()
  const router = useRouter()
  const { organisation, agents } = useWorkspace()
  const [agentId, setAgentId] = React.useState(
    () => (agents.find((a) => a.name.trim().toLowerCase() === "mak") ?? agents[0])?.id ?? "",
  )
  const [text, setText] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const agent = agents.find((a) => a.id === agentId)
  const name = displayName(agent?.name ?? "your agent")
  const send = useMutation(trpc.conversations.send.mutationOptions())

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const wanted = text.trim()
    if (!wanted || !agentId) return
    setError(null)
    const conversationId = crypto.randomUUID()
    try {
      await send.mutateAsync({
        organisationId: organisation.id,
        agentId,
        conversationId,
        text: `Make me a playbook: ${wanted}`,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
      // Its reply is on its way there: the chat picks it up.
      router.push(`/agents/${agentId}?c=${conversationId}`)
      onClose()
    } catch (e) {
      setError(errorInfo(e).message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <div className="flex items-center gap-3">
              {agent && <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-10" />}
              <div className="flex flex-col">
                <DialogTitle>Create a playbook with {name}</DialogTitle>
                <DialogDescription>
                  Say what you want run for you, in your own words. {name} builds it in a new chat and asks
                  about anything missing.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Textarea
              aria-label="What the playbook should do"
              autoFocus
              rows={4}
              maxLength={2000}
              placeholder="e.g. Every morning, send me the best crypto opportunities"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit(e)
              }}
            />
            <div className="flex flex-wrap gap-1">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setText(example)}
                  className="rounded-md px-2 py-1 text-left t-meta text-g-3 ring-1 ring-border ring-inset transition-colors hover:bg-(--g-hover) hover:text-g-1"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          {agents.length > 1 && (
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="describe-agent" className="t-label text-g-1">
                Who builds and runs it
              </label>
              <div className="w-56">
                <SelectField
                  id="describe-agent"
                  label="Who builds and runs it"
                  value={agentId}
                  options={agents.map((a) => ({ value: a.id, label: `${displayName(a.name)} · ${a.role}` }))}
                  onChange={setAgentId}
                />
              </div>
            </div>
          )}

          {error && <FieldError>{error}</FieldError>}

          <DialogFooter>
            <Button type="button" variant="ghost" className="sm:mr-auto" onClick={onBuild}>
              <BlocksIcon data-icon="inline-start" />
              Build it step by step
            </Button>
            <Button type="submit" disabled={!text.trim() || !agentId || send.isPending}>
              {send.isPending ? <Spinner data-icon="inline-start" /> : <ArrowUpIcon data-icon="inline-start" />}
              Ask {name}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
