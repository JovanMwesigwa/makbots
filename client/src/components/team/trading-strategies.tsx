"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BookmarkPlusIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorInfo } from "@/lib/api/errors"
import type { SessionRole, TradingSession, TradingStrategy } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** A session's length, as Playbooks says it: "24 hours", "90 minutes". */
export function lengthWords(minutes: number) {
  if (minutes < 60) return `${minutes} minutes`
  const hours = +(minutes / 60).toFixed(2)
  return `${hours} ${hours === 1 ? "hour" : "hours"}`
}

/** "$50 · 8 markets · 2x · 72 hours": a strategy's setup in a line. */
export function strategyLine(s: TradingStrategy) {
  const markets = s.rules.markets.length
  return [
    `$${s.budgetUsd.toLocaleString()}`,
    markets ? `${markets} ${markets === 1 ? "market" : "markets"}` : "Scout picks",
    `${s.rules.maxLeverage}x`,
    lengthWords(s.minutes),
  ].join(" · ")
}

/** The strategies to start from: makbots' templates, then the user's own. */
export function useTradingStrategies() {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  return useQuery(trpc.tradingStrategies.list.queryOptions({ organisationId: organisation.id }))
}

/** Saves a session's setup (its limits, budget, length and each role's words) to Playbooks, to start again in any group. */
export function SaveStrategyButton({
  session,
  disabled,
  className,
}: {
  session: TradingSession
  disabled?: boolean
  className?: string
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const [open, setOpen] = React.useState(false)
  const [name, setName] = React.useState("")
  const [summary, setSummary] = React.useState("")
  const save = useMutation(
    trpc.tradingStrategies.save.mutationOptions({
      onSuccess: (saved) => {
        void queryClient.invalidateQueries(trpc.tradingStrategies.list.queryFilter())
        setOpen(false)
        toast.add({
          title: "Strategy saved",
          description: `${saved.name} is in Playbooks, under Trading strategies. Start it in any group.`,
          type: "success",
        })
      },
    }),
  )
  const minutes = Math.round((new Date(session.endsAt).getTime() - new Date(session.startedAt).getTime()) / 60000)
  // One brief per role: the first member's in it.
  const briefs: Partial<Record<SessionRole, string>> = {}
  for (const m of session.members) if (!briefs[m.role]) briefs[m.role] = m.brief

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    save.mutate({
      organisationId: organisation.id,
      name: name.trim(),
      summary: summary.trim() || undefined,
      budgetUsd: session.budgetUsd,
      minutes: Math.min(Math.max(minutes, 15), 72 * 60),
      rules: session.rules,
      briefs,
    })
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="outline"
              aria-label="Save as strategy"
              className={className}
              disabled={disabled}
              onClick={() => {
                save.reset()
                setName("")
                setSummary("")
                setOpen(true)
              }}
            />
          }
        >
          <BookmarkPlusIcon />
        </TooltipTrigger>
        <TooltipContent>Save as strategy</TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={(next) => !next && !save.isPending && setOpen(false)}>
        <DialogContent className="flex flex-col gap-0 p-0 sm:max-w-md">
          <form onSubmit={submit} className="flex flex-col">
            <DialogHeader className="gap-1 border-b border-border/60 px-6 pt-6 pb-4">
              <DialogTitle>Save as strategy</DialogTitle>
              <DialogDescription>
                Its markets, limits, budget, length and what each role does go to Playbooks, to start again in any
                group.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-5 px-6 py-5">
              <label className="flex flex-col gap-1.5">
                <span className="t-label text-g-1">Name</span>
                <Input
                  autoFocus
                  maxLength={80}
                  placeholder="e.g. Weekend momentum"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="t-label text-g-1">What it does</span>
                <Textarea
                  rows={2}
                  maxLength={200}
                  placeholder="Optional, a line to tell it apart"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  className="min-h-0 resize-none"
                />
              </label>
              <p className="t-meta text-g-3">
                {session.rules.markets.length
                  ? `Markets: ${session.rules.markets.join(", ")}.`
                  : "No markets: a scout picks them each time."}{" "}
                ${session.budgetUsd.toLocaleString()} for {lengthWords(Math.min(Math.max(minutes, 15), 72 * 60))}, up to{" "}
                {session.rules.maxLeverage}x.
              </p>
            </div>
            <DialogFooter className="border-t border-border/60 px-6 py-4">
              {save.error && <FieldError className="mr-auto self-center">{errorInfo(save.error).message}</FieldError>}
              <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim() || save.isPending}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
