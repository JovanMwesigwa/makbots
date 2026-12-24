"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BookOpenIcon, CandlestickChartIcon, CheckIcon, PencilIcon, RepeatIcon } from "lucide-react"
import posthog from "posthog-js"

import { useChatSender } from "@/components/agents/chat-sender"
import { PanelLink } from "@/components/agents/market-cards"
import { useWorkspace } from "@/components/agents/use-workspace"
import { MODES, Segmented, VENUE_WORDS } from "@/components/apps/playbook-controls"
import { StartDialog, type Values } from "@/components/apps/playbooks-center"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Playbook, PlaybookMode, PlaybookOffer } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/** A playbook the agent offered (playbook_offer), from its tool's output. */
export function playbookOfferOf(output: unknown): PlaybookOffer | null {
  const offer = (output as { playbookOffer?: Partial<PlaybookOffer> } | null)?.playbookOffer
  return offer && typeof offer.template === "string" && typeof offer.sentence === "string" && offer.settings
    ? (offer as PlaybookOffer)
    : null
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Whether a running playbook is this offer: the same playbook, agent and what it watches. */
function isRunning(p: Playbook, offer: PlaybookOffer) {
  return (
    p.template === offer.template &&
    p.agent.id === offer.agentId &&
    ["market", "markets", "topic"].every((k) => (p.settings[k] ?? null) === (offer.settings[k] ?? null))
  )
}

/**
 * "Turn this into a playbook?": what an agent offers after a trade, a bet or
 * ideas (or for /automate), filled in from them. One tap adds it, in the
 * mode picked here; "Edit first" opens it to change anything. Nothing runs
 * until then.
 */
export function PlaybookOfferCard({ offer }: { offer: PlaybookOffer }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation, agents } = useWorkspace()
  const organisationId = organisation.id
  const list = useQuery(trpc.playbooks.list.queryOptions({ organisationId }))
  const catalog = useQuery(trpc.playbooks.catalog.queryOptions({ organisationId }))
  const [mode, setMode] = React.useState<PlaybookMode>(offer.mode)
  const [editing, setEditing] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const running = list.data?.find((p) => isRunning(p, offer))
  const listKey = trpc.playbooks.list.queryKey({ organisationId })
  const agentName = displayName(agents.find((a) => a.id === offer.agentId)?.name ?? "Your agent")

  const added = (made: Playbook) =>
    queryClient.setQueryData(listKey, (old: Playbook[] | undefined) => [made, ...(old ?? [])])
  const start = useMutation(
    trpc.playbooks.start.mutationOptions({
      onSuccess: (made) => {
        posthog.capture("playbook_started", {
          source: "chat_offer",
          template: made.template,
          mode: made.mode,
          is_custom: !!made.customId,
          agent_id: made.agent.id,
        })
        added(made)
        toast.add({ title: `${made.name} added`, description: MODES[made.mode].hint, type: "success" })
      },
      onError: (e) => setError(errorInfo(e).message),
    }),
  )

  const add = () => {
    setError(null)
    start.mutate({
      organisationId,
      agentId: offer.agentId,
      template: offer.template,
      settings: { ...(offer.settings as Values), timeZone: browserZone() },
      mode,
      name: offer.name,
    })
  }

  const info = catalog.data?.find((p) => p.key === offer.template && !p.custom) ?? null

  return (
    <div className="flex max-w-md flex-col overflow-hidden rounded-(--g-r-xl) border border-border bg-card shadow-xs">
      <div className="flex items-start gap-3 px-4 pt-3.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[30%] bg-primary/10 text-primary">
          {offer.venue ? <CandlestickChartIcon className="size-4" /> : <RepeatIcon className="size-4" />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="t-caption text-g-3">Turn this into a playbook?</span>
          <span className="truncate t-label text-g-1">{offer.name}</span>
        </div>
        {offer.venue && (
          <span className="shrink-0 rounded-full bg-(--g-tag) px-2 py-0.5 t-caption text-g-3">
            {VENUE_WORDS[offer.venue]}
          </span>
        )}
      </div>

      <p className="mx-4 mt-3 rounded-(--g-r-lg) bg-(--g-well) px-3 py-2.5 t-side text-g-1">{offer.sentence}</p>

      {running ? (
        <div className="flex items-center gap-2 px-4 py-3.5">
          <CheckIcon className="size-4 text-(--g-st-done-text)" />
          <span className="min-w-0 flex-1 t-side text-g-2">
            {agentName} runs it · {MODES[running.mode].badge}
          </span>
          <PanelLink kind="playbooks" href="/apps?tab=playbooks">
            Playbooks
          </PanelLink>
        </div>
      ) : (
        <div className="flex flex-col gap-3 px-4 py-3.5">
          {offer.modes.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <Segmented
                label="How it acts"
                value={mode}
                options={offer.modes.map((m) => ({ value: m, label: MODES[m].label, icon: MODES[m].icon }))}
                onChange={setMode}
              />
              <span className={cn("t-meta", mode === "live" ? "text-g-1" : "text-g-3")}>{MODES[mode].hint}</span>
            </div>
          )}
          {error && <FieldError>{error}</FieldError>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={start.isPending} onClick={add}>
              {start.isPending ? <Spinner data-icon="inline-start" /> : <BookOpenIcon data-icon="inline-start" />}
              Add playbook
            </Button>
            <Button size="sm" variant="secondary" disabled={!info} onClick={() => setEditing(true)}>
              <PencilIcon data-icon="inline-start" />
              Edit first
            </Button>
          </div>
        </div>
      )}

      {editing && info && (
        <StartDialog
          playbook={info}
          agents={agents}
          organisationId={organisationId}
          prefill={{ values: offer.settings as Values, mode, agentId: offer.agentId, name: offer.name }}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  )
}

/**
 * "Automate": on a trade, bet or idea card in the chat, asks the agent to
 * turn it into a playbook, which it offers as a card, filled in. None
 * outside a chat.
 */
export function AutomateButton({ what, className }: { what: string; className?: string }) {
  const sender = useChatSender()
  const [sending, setSending] = React.useState(false)
  if (!sender) return null
  return (
    <button
      type="button"
      disabled={sending}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 t-meta font-medium text-primary outline-hidden hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
        className,
      )}
      onClick={async () => {
        setSending(true)
        await sender.send(`/automate ${what}`)
        setSending(false)
      }}
    >
      <RepeatIcon className="size-3.5" />
      Automate
    </button>
  )
}
