"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BookOpenIcon, MessageSquareIcon, PauseIcon, PencilIcon, PlayIcon, PlusIcon, SendIcon, XIcon } from "lucide-react"

import { useAgent } from "@/components/agents/use-workspace"
import { PriceMoves, MODES, StatusBadge } from "@/components/apps/playbook-controls"
import { deliveryOf, deliveryWords } from "@/components/apps/playbook-delivery"
import { EditPlaybookDialog } from "@/components/apps/playbook-edit"
import { useRunPlaybookNow } from "@/components/apps/playbooks-center"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { FinishedGroup } from "@/components/apps/finished-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Playbook } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useSessionStore, type SplitPane } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"

/** "Today 18:30", "Mon 7 Dec 08:00". */
function when(iso: string): string {
  const date = new Date(iso)
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  if (date.toDateString() === new Date().toDateString()) return `Today ${time}`
  return `${date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} ${time}`
}

/**
 * An agent's playbooks beside its chat: what it runs for the user, each
 * with its status, when it runs next and what it did last; pausing and
 * resuming them (one, or all at once), and opening the chat each reports in.
 */
export function AgentPlaybooks({ agentId, pane, onClose }: { agentId: string; pane: SplitPane; onClose?: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agent, workspace } = useAgent(agentId)
  const organisationId = workspace.organisation.id
  const list = useQuery({
    ...trpc.playbooks.list.queryOptions({ organisationId }),
    // Reports come in on their own: the panel keeps up while it's open.
    refetchInterval: 60_000,
  })
  const key = trpc.playbooks.list.queryKey({ organisationId })
  const put = (playbook: Playbook) =>
    queryClient.setQueryData(key, (old: Playbook[] | undefined) =>
      old?.map((p) => (p.id === playbook.id ? playbook : p)),
    )
  const update = useMutation(
    trpc.playbooks.update.mutationOptions({
      onSuccess: put,
      onError: (e) => toast.add({ title: "Couldn't change it", description: errorInfo(e).message, type: "error" }),
    }),
  )
  const [pausingAll, setPausingAll] = React.useState(false)

  const mine = (list.data ?? []).filter((p) => p.agent.id === agentId)
  const active = mine.filter((p) => p.status === "active")
  const stopped = mine.filter((p) => p.status !== "active")
  // Flat, as strategies are: a heading, then rows between hairlines.
  const rows = (items: Playbook[]) => (
    <ul className="-mx-2 flex flex-col divide-y divide-border/60">
      {items.map((playbook) => (
        <PlaybookItem
          key={playbook.id}
          playbook={playbook}
          pane={pane}
          organisationId={organisationId}
          busy={update.isPending}
          onPause={(paused) => update.mutate({ organisationId, id: playbook.id, paused })}
        />
      ))}
    </ul>
  )
  const title = `${displayName(agent.name)}'s playbooks`

  const pauseAll = async () => {
    setPausingAll(true)
    try {
      for (const p of active) put(await update.mutateAsync({ organisationId, id: p.id, paused: true }))
      toast.add({ title: "Paused them all", description: "Resume any of them when you're ready.", type: "success" })
    } catch {
      // Said by the mutation's own error.
    } finally {
      setPausingAll(false)
      void queryClient.invalidateQueries({ queryKey: key })
    }
  }

  return (
    <section aria-label={title} className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="truncate t-body-strong text-g-1">{title}</h2>
        <span className="t-meta text-g-4 tabular-nums">{mine.length}</span>
        {onClose && (
          <button type="button" aria-label={`Hide ${title.toLowerCase()}`} className={cn(ICON, "ml-auto")} onClick={onClose}>
            <XIcon className="size-4" />
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        {list.isPending ? (
          <>
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-16 rounded-lg" />
          </>
        ) : list.isError ? (
          <p className="t-side text-g-3">Playbooks couldn&apos;t be loaded. Try again in a moment.</p>
        ) : mine.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="t-side text-g-3">
              {displayName(agent.name)} isn&apos;t running any playbooks. Give it one: a weekly buy, a safety net, a
              morning brief, or one you build.
            </p>
            <Button size="sm" variant="secondary" nativeButton={false} render={<Link href="/apps?tab=playbooks" />}>
              <PlusIcon data-icon="inline-start" />
              Browse playbooks
            </Button>
          </div>
        ) : (
          <>
            {active.length > 0 && (
              <div className="flex flex-col gap-1">
                <h3 className="t-caption text-g-4">Running · {active.length}</h3>
                {rows(active)}
              </div>
            )}
            {stopped.length > 0 && (
              <FinishedGroup
                title={`Paused or done · ${stopped.length}`}
                active={active.length}
                headerClassName="rounded-md py-1 t-caption text-g-4"
              >
                <div className="flex flex-col gap-1 pt-1">{rows(stopped)}</div>
              </FinishedGroup>
            )}
          </>
        )}
      </div>

      {mine.length > 0 && (
        <footer className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2.5">
          <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/apps?tab=playbooks" />}>
            <PlusIcon data-icon="inline-start" />
            Add
          </Button>
          {active.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-destructive hover:text-destructive"
              disabled={pausingAll}
              onClick={() => void pauseAll()}
            >
              <PauseIcon data-icon="inline-start" />
              Pause everything
            </Button>
          )}
        </footer>
      )}
    </section>
  )
}

/** One playbook: its name and mode, its sentence, status, next run and last report. */
function PlaybookItem({
  playbook,
  pane,
  organisationId,
  busy,
  onPause,
}: {
  playbook: Playbook
  pane: SplitPane
  organisationId: string
  busy: boolean
  onPause: (paused: boolean) => void
}) {
  const openConversation = useSessionStore((s) => s.openConversation)
  const runNow = useRunPlaybookNow(organisationId)
  const [editingAfter, setEditingAfter] = React.useState(false)
  const running = playbook.status === "active"
  return (
    <li className="flex flex-col gap-2 px-2 py-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate t-label text-g-1">{playbook.name}</span>
            <StatusBadge status={playbook.status} />
            {playbook.venue && (
              <span className="shrink-0 rounded-full bg-(--g-tag) px-2 py-0.5 t-caption text-g-3">
                {MODES[playbook.mode].badge}
              </span>
            )}
          </span>
          {running && playbook.nextRunAt && <span className="t-meta text-g-4">Next {when(playbook.nextRunAt)}</span>}
        </div>
        <Switch
          aria-label={running ? `Pause ${playbook.name}` : `Resume ${playbook.name}`}
          checked={running}
          disabled={busy}
          onCheckedChange={(on) => onPause(!on)}
        />
      </div>

      <p className="text-[12.5px] leading-snug text-g-2">{playbook.sentence}</p>
      {playbook.steps.length > 0 && (
        <p className="flex items-start gap-1.5 t-meta text-g-3">
          <SendIcon aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
          {deliveryWords(deliveryOf(playbook), displayName(playbook.agent.name))}
        </p>
      )}

      {playbook.lastEvent?.text && (
        <p className="rounded-md bg-(--g-well) px-2.5 py-2 text-[12px] leading-snug text-g-2">
          <span className="block t-meta text-g-4">{when(playbook.lastEvent.at)}</span>
          <PriceMoves text={playbook.lastEvent.text} />
        </p>
      )}

      <div className="-ml-2 flex flex-wrap gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={runNow.isPending}
          onClick={() =>
            runNow.mutate(
              { organisationId, id: playbook.id },
              // Its report is in its chat: shown there, beside the panel.
              { onSuccess: (ran) => ran.reported && ran.playbook.conversationId && openConversation(pane, ran.playbook.conversationId) },
            )
          }
        >
          {runNow.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
          Run now
        </Button>
        {playbook.conversationId && (
          <Button size="sm" variant="ghost" onClick={() => openConversation(pane, playbook.conversationId!)}>
            <MessageSquareIcon data-icon="inline-start" />
            Open its chat
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setEditingAfter(true)}>
          <PencilIcon data-icon="inline-start" />
          Edit
        </Button>
        {playbook.status === "done" && (
          <Button size="sm" variant="ghost" onClick={() => onPause(false)}>
            <PlayIcon data-icon="inline-start" />
            Start again
          </Button>
        )}
      </div>
      {editingAfter && (
        <EditPlaybookDialog
          open
          playbook={playbook}
          organisationId={organisationId}
          agentName={displayName(playbook.agent.name)}
          onClose={() => setEditingAfter(false)}
        />
      )}
    </li>
  )
}
