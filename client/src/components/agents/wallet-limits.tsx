"use client"

import * as React from "react"
import { FingerprintIcon } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { notOn, useWalletKey } from "@/components/apps/agent-access"
import { AppMark } from "@/components/apps/apps-catalog"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

const AMOUNT = /^\d+(\.\d{1,18})?$/

/**
 * An agent's spending limit on the user's Altana wallet, shown in the chat
 * (altana_show_limits) to change right there: the most it may send in one
 * payment. An agent that can't spend from the wallet yet is allowed on the
 * same Save (with the passkey if the wallet's key needs setting up). Read live, so an old card shows it as it is.
 */
export function WalletLimits({ agentId, agentName }: { agentId: string; agentName: string }) {
  const trpc = useTRPC()
  const key = useQuery(trpc.integrations.altanaKey.queryOptions())
  const grants = useQuery(trpc.integrations.grants.queryOptions())
  const spending = useQuery(trpc.integrations.altanaSpending.queryOptions())

  const ready = key.data && grants.data && spending.data
  const sends = !!grants.data
    ?.find((g) => g.integration === "altana" && g.agentId === agentId)
    ?.permissions.includes("send")
  const canSpend = !!key.data?.key && key.data.needs === null && sends
  const current = spending.data?.find((r) => r.agentId === agentId)?.limit ?? null

  return (
    <div className="flex w-full max-w-md flex-col overflow-hidden rounded-(--g-r-xl) bg-foreground/4 ring-1 ring-border/50">
      <div className="flex items-center gap-2 px-4 pt-3 pb-1 text-[13px]">
        <AppMark appKey="altana" className="size-4" />
        <span className="font-medium text-g-1">{displayName(agentName)}&apos;s spending limit</span>
      </div>
      {ready ? (
        <SpendingLimit key={`${current}:${canSpend}`} agentId={agentId} current={current} canSpend={canSpend} />
      ) : (
        <div className="px-4 pt-2 pb-3">
          <Skeleton className="h-9 w-full" />
        </div>
      )}
    </div>
  )
}

/** The most it may send in one payment, and Save (always there, on once there's something to save). */
function SpendingLimit({ agentId, current, canSpend }: { agentId: string; current: string | null; canSpend: boolean }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const id = React.useId()
  const allow = useWalletKey()
  const [value, setValue] = React.useState(current ?? "")
  const setLimit = useMutation(trpc.integrations.setAltanaSpending.mutationOptions())
  const setGrant = useMutation(trpc.integrations.setGrant.mutationOptions())
  const [saving, setSaving] = React.useState(false)
  const limit = value.trim()
  const valid = !limit || AMOUNT.test(limit)
  const changed = limit !== (current ?? "")

  const save = async () => {
    setSaving(true)
    try {
      if (changed) await setLimit.mutateAsync({ agentId, limit: limit || null })
      if (!canSpend) {
        notOn(await allow())
        await setGrant.mutateAsync({ integration: "altana", agentId, permissions: ["view", "send"] })
      }
      await queryClient.invalidateQueries(trpc.integrations.altanaSpending.queryFilter())
      await queryClient.invalidateQueries(trpc.integrations.grants.queryFilter())
      toast.add({ title: canSpend ? "Limit saved" : "It can spend now", type: "success" })
    } catch (error) {
      toast.add({ title: "Couldn't save", description: errorInfo(error).message, type: "error" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="flex items-center gap-3 px-4 py-2.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && (changed || !canSpend) && !saving) void save()
      }}
    >
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] font-medium text-g-1">Per payment</span>
        <span className="truncate text-[12px] text-g-3">
          {!canSpend ? "Can't spend yet" : current ? `Up to $${current} a payment` : "No limit"}
        </span>
      </label>
      <InputGroup className="w-28 shrink-0">
        <InputGroupAddon>
          <InputGroupText>$</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          inputMode="decimal"
          placeholder="No limit"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!valid}
        />
      </InputGroup>
      <Button type="submit" size="sm" disabled={!valid || (!changed && canSpend) || saving}>
        {saving ? <Spinner data-icon="inline-start" /> : !canSpend && <FingerprintIcon data-icon="inline-start" />}
        {canSpend ? "Save" : "Allow"}
      </Button>
    </form>
  )
}
