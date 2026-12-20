"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { CandlestickChartIcon, PlayIcon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react"

import { AgentAvatarStack } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { strategyLine, useTradingStrategies } from "@/components/team/trading-strategies"
import { membersOf, useTeamChats } from "@/components/team/use-team-chat"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { errorInfo } from "@/lib/api/errors"
import type { TradingStrategy } from "@/lib/api/types"
import { teamKey } from "@/lib/team-key"
import { useSessionStore } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

/**
 * Trading strategies, Playbooks' Strategies tab: session setups to start in a group chat.
 * The user's own (saved from a session) first, then makbots' templates. Start
 * in a group opens that group's session form, filled in.
 */
export function TradingStrategiesSection({ query }: { query: string }) {
  const strategies = useTradingStrategies()
  const [starting, setStarting] = React.useState<TradingStrategy | null>(null)
  const [deleting, setDeleting] = React.useState<TradingStrategy | null>(null)

  const q = query.trim().toLowerCase()
  const all = strategies.data ?? []
  const shown = [...all.filter((s) => s.own), ...all.filter((s) => !s.own)].filter(
    (s) => !q || `${s.name} ${s.summary} ${s.style} ${s.rules.markets.join(" ")}`.toLowerCase().includes(q),
  )
  return (
    <div className="flex flex-col gap-3">
      <p className="t-side text-g-3">
        Setups for a trading session: markets, limits and what each agent does. Start one in a group and change anything
        before it runs. Save your own with Save as strategy, under any session.
      </p>
      {strategies.isPending ? (
        <div className="glass-card flex flex-col gap-1 rounded-(--g-r-2xl) border border-border p-2 shadow-xs">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 rounded-(--g-r-xl)" />
          ))}
        </div>
      ) : strategies.isError ? (
        <p className="py-10 text-center t-side text-g-3">Strategies couldn&apos;t be loaded. Try again in a moment.</p>
      ) : shown.length === 0 ? (
        <p className="py-10 text-center t-side text-g-3">No strategies match “{query.trim()}”.</p>
      ) : (
        <ul className="glass-card flex flex-col gap-1 rounded-(--g-r-2xl) border border-border p-2 shadow-xs">
          {shown.map((strategy, index) => (
            <StrategyRow
              key={strategy.id}
              strategy={strategy}
              index={index}
              onStart={() => setStarting(strategy)}
              onDelete={() => setDeleting(strategy)}
            />
          ))}
        </ul>
      )}

      <PickGroupDialog strategy={starting} onClose={() => setStarting(null)} />
      <DeleteStrategyDialog strategy={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}

function StrategyRow({
  strategy,
  index,
  onStart,
  onDelete,
}: {
  strategy: TradingStrategy
  index: number
  onStart: () => void
  onDelete: () => void
}) {
  const rise = useAnimation("rise", { index })
  const Icon = strategy.own ? SparklesIcon : CandlestickChartIcon
  const markets = strategy.rules.markets.join(", ")
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-(--g-r-xl) px-3 py-3 transition-colors hover:bg-(--g-well) sm:flex-nowrap"
      {...rise}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[30%] bg-primary/10 text-primary">
        <Icon className="size-4.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="t-label text-g-1">{strategy.name}</span>
        {strategy.summary && <span className="t-meta text-g-3">{strategy.summary}</span>}
        <span className="t-meta text-g-4 sm:truncate" title={markets || undefined}>
          {strategy.style} · {strategyLine(strategy)}
          {markets && ` · ${markets}`}
        </span>
      </div>
      <div className="ml-13 flex shrink-0 items-center gap-1 sm:ml-0">
        {strategy.own && (
          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${strategy.name}`} onClick={onDelete}>
            <Trash2Icon />
          </Button>
        )}
        <Button variant="secondary" onClick={onStart}>
          <PlayIcon data-icon="inline-start" />
          Start in a group
        </Button>
      </div>
    </li>
  )
}

/** Which group trades it: opens that group with its session form filled in. */
function PickGroupDialog({ strategy, onClose }: { strategy: TradingStrategy | null; onClose: () => void }) {
  const router = useRouter()
  const { agents } = useWorkspace()
  const { chats, query } = useTeamChats()
  const requestStrategy = useSessionStore((s) => s.requestStrategy)
  const setPanel = useSessionStore((s) => s.setPanel)

  const pick = (teamChatId: string) => {
    if (!strategy) return
    requestStrategy({ teamChatId, strategyId: strategy.id })
    setPanel(teamKey(teamChatId), "main", "trading")
    onClose()
    router.push(`/team/${teamChatId}`)
  }

  return (
    <Dialog open={strategy !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex flex-col gap-0 p-0 sm:max-w-md">
        <DialogHeader className="gap-1 border-b border-border/60 px-6 pt-6 pb-4">
          <DialogTitle>Start {strategy?.name}</DialogTitle>
          <DialogDescription>
            Pick the group that trades it. Its session form opens filled in, on paper first; nothing starts until you
            press Start.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col p-2">
          {query.isPending ? (
            <div className="flex items-center gap-2 px-4 py-4 t-side text-g-3">
              <Spinner /> Loading your groups
            </div>
          ) : chats.length === 0 ? (
            <div className="flex flex-col items-start gap-3 px-4 py-4">
              <p className="t-side text-g-3">You have no groups yet. Make one with your agents, then start it there.</p>
              <Button nativeButton={false} render={<Link href="/team/new" />} onClick={onClose}>
                <PlusIcon data-icon="inline-start" />
                Create group
              </Button>
            </div>
          ) : (
            <ul className="flex flex-col">
              {chats.map((chat) => {
                const members = membersOf(chat, agents)
                return (
                  <li key={chat.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 rounded-(--g-r-xl) px-4 py-3 text-left outline-hidden transition-colors hover:bg-(--g-well) focus-visible:bg-(--g-well)"
                      onClick={() => pick(chat.id)}
                    >
                      <AgentAvatarStack agents={members} className="size-8" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate t-label text-g-1">{chat.name}</span>
                        <span className="t-meta text-g-3">
                          {members.length} {members.length === 1 ? "member" : "members"}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function DeleteStrategyDialog({ strategy, onClose }: { strategy: TradingStrategy | null; onClose: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const remove = useMutation(
    trpc.tradingStrategies.remove.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(trpc.tradingStrategies.list.queryFilter())
        onClose()
        toast.add({ title: "Strategy deleted", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't delete it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return (
    <AlertDialog open={strategy !== null} onOpenChange={(open) => !open && !remove.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {strategy?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            It&apos;s taken out of Playbooks. Sessions already started from it keep running as they are.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => strategy && remove.mutate({ organisationId: organisation.id, id: strategy.id })}
          >
            {remove.isPending ? <Spinner data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
