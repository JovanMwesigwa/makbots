"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { connectionOf } from "@/components/apps/apps-catalog"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, AgentSpending } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const AMOUNT = /^\d+(\.\d{1,18})?$/

/** Each agent with access to the user's wallet, and the most it may send in one payment. */
export function SpendingSection() {
  const trpc = useTRPC()
  const { agents } = useWorkspace()
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const hasWallet = !!connectionOf("altana", connections.data)
  const spending = useQuery({ ...trpc.integrations.altanaSpending.queryOptions(), enabled: hasWallet })

  if (connections.isPending || (hasWallet && spending.isPending))
    return <Skeleton className="h-40 w-full rounded-(--g-r-xl)" />

  if (!hasWallet)
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <p className="t-side text-g-3">No wallet yet.</p>
        <Button nativeButton={false} render={<Link href="/apps/altana" />}>
          Set up a wallet
        </Button>
      </div>
    )

  const rows = (spending.data ?? []).flatMap((row) => {
    const agent = agents.find((a) => a.id === row.agentId)
    return agent ? [{ agent, row }] : []
  })
  if (rows.length === 0)
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <p className="t-side text-g-3">No agents use your wallet yet.</p>
        <Button variant="secondary" nativeButton={false} render={<Link href="/apps/altana" />}>
          Give agents access
        </Button>
      </div>
    )

  return (
    <div className="-mx-2 flex flex-col">
      {rows.map(({ agent, row }) => (
        <AgentLimit key={agent.id} agent={agent} row={row} />
      ))}
    </div>
  )
}

/** An agent's row: its name, and one amount, the most it may send in a payment. */
function AgentLimit({ agent, row }: { agent: Agent; row: AgentSpending }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const id = React.useId()
  const [limit, setLimit] = React.useState(row.limit ?? "")
  const save = useMutation(
    trpc.integrations.setAltanaSpending.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.integrations.altanaSpending.queryFilter())
        toast.add({ title: "Limit saved", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't save the limit", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const value = limit.trim()
  const valid = !value || AMOUNT.test(value)
  const changed = value !== (row.limit ?? "")

  return (
    <form
      className="flex items-center gap-3 border-border/60 px-2 py-3.5 not-last:border-b"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && changed) save.mutate({ agentId: agent.id, limit: value || null })
      }}
    >
      <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-9" />
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate t-label text-g-1">{displayName(agent.name)}</span>
        <span className={cn("truncate t-meta", row.limit ? "text-primary" : "text-g-3")}>
          {row.limit ? `Up to $${row.limit} a payment` : row.canSend ? "No limit" : "Can't send yet"}
        </span>
      </label>
      <InputGroup className="w-32 shrink-0">
        <InputGroupAddon>
          <InputGroupText>$</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          inputMode="decimal"
          placeholder="No limit"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          aria-invalid={!valid}
        />
      </InputGroup>
      {/* Always there, so nothing moves while typing: on once there's a change to save. */}
      <Button type="submit" size="sm" disabled={!changed || !valid || save.isPending}>
        {save.isPending && <Spinner data-icon="inline-start" />}
        Save
      </Button>
    </form>
  )
}
