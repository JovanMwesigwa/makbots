"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDownIcon } from "lucide-react"

import { APPS, AppIcon, LIVE_APPS, connectionOf, type AppPermission } from "@/components/apps/apps-catalog"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { type AltanaGrant, grantAltanaSession } from "@/lib/altana"
import { ShownError, errorInfo } from "@/lib/api/errors"
import type { AltanaChainKey } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/** The integrations agents can be given access to (Google Calendar, Gmail…). */
/** An integration's key (the backend's registry), e.g. "google_calendar". */
export type IntegrationKey = string

const permissionsOfApp = (integration: string): AppPermission[] =>
  APPS.find((a) => a.key === integration)?.permissions ?? []

/**
 * One permission switched on or off, keeping the rest consistent: on brings
 * what it needs (changing an event needs seeing it), off takes what needs it.
 */
function toggle(all: AppPermission[], current: string[], key: string, on: boolean): string[] {
  const next = new Set(current)
  if (on) {
    const add = (k: string) => {
      next.add(k)
      all.find((p) => p.key === k)?.requires?.forEach(add)
    }
    add(key)
  } else {
    const remove = (k: string) => {
      next.delete(k)
      all.filter((p) => p.requires?.includes(k)).forEach((p) => remove(p.key))
    }
    remove(key)
  }
  return all.map((p) => p.key).filter((k) => next.has(k))
}

/**
 * The signed-in user's grants: which agents may do what with their connected
 * accounts. `permissionsOf` reads one agent's; `setPermission` switches one
 * permission for one or more agents (shown at once while it saves).
 */
/** A row of a flat list, divided by a line. */
const ROW = "border-border/60 not-last:border-b"

export function useGrants() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const grants = useQuery(trpc.integrations.grants.queryOptions())
  /** Changes being saved: `${integration}:${agentId}` → the permissions it's going to. */
  const [saving, setSaving] = React.useState<Record<string, string[]>>({})
  const mutation = useMutation(trpc.integrations.setGrant.mutationOptions())
  const walletKey = useWalletKey()

  const permissionsOf = (integration: string, agentId: string): string[] =>
    saving[`${integration}:${agentId}`] ??
    grants.data?.find((g) => g.integration === integration && g.agentId === agentId)?.permissions ??
    []

  async function setPermission(integration: IntegrationKey, agentIds: string[], key: string, on: boolean) {
    const all = permissionsOfApp(integration)
    const changes = agentIds
      .map((agentId) => {
        const current = permissionsOf(integration, agentId)
        return { agentId, current, next: toggle(all, current, key, on) }
      })
      .filter((c) => c.next.join() !== c.current.join())
    if (changes.length === 0) return
    // Spending from the Altana wallet (payments, swaps, Aave) goes through
    // the wallet's key: set up with the passkey the first time it's needed
    // (or renewed, when it doesn't cover something new), once for everyone.
    // A dapp used from the Privy wallet only needs no key.
    const connections = await queryClient.fetchQuery(trpc.integrations.list.queryOptions())
    const hasAltana = connections.some((c) => c.provider === "altana")
    const keyed = (keys: string[]) => hasAltana && spendsFromWallet(integration, keys)
    setSaving((s) => ({ ...s, ...Object.fromEntries(changes.map((c) => [`${integration}:${c.agentId}`, c.next])) }))
    const results: PromiseSettledResult<unknown>[] = []
    try {
      if (changes.some((c) => keyed(c.next) && !keyed(c.current))) notOn(await walletKey())
      results.push(
        ...(await Promise.allSettled(
          changes.map((c) => mutation.mutateAsync({ integration, agentId: c.agentId, permissions: c.next })),
        )),
      )
    } catch (error) {
      results.push({ status: "rejected", reason: error })
    }
    await queryClient.invalidateQueries(trpc.integrations.grants.queryFilter())
    setSaving((s) => {
      const next = { ...s }
      for (const c of changes) delete next[`${integration}:${c.agentId}`]
      return next
    })
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected")
    if (failed.length) {
      toast.add({
        title: `Couldn't change ${failed.length === 1 ? "an agent's access" : `${failed.length} agents' access`}`,
        description: errorInfo(failed[0].reason).message,
        type: "error",
      })
    }
  }

  const isSaving = (integration: string, agentId: string) => saving[`${integration}:${agentId}`] !== undefined
  return { grants, permissionsOf, setPermission, isSaving }
}

/** Whether these permissions on an app spend from the Altana wallet (they need the wallet's key). */
export function spendsFromWallet(integration: string, keys: readonly string[]): boolean {
  return permissionsOfApp(integration).some((p) => p.walletKey && keys.includes(p.key))
}

/**
 * The wallet's key, which every agent spends through: set up now with the
 * passkey if there's none, or renewed if it has expired or doesn't cover
 * what agents may now use (a network, a token, an app). `renew` makes a
 * new one anyway (an approval card said it's needed); `chain` is the
 * network it must work on. The current key keeps working until the new
 * one is granted, so a failure leaves things as they were. Returns the
 * networks it couldn't be set up on, in words (none if nothing was needed).
 * `addToken`: a token not added to the wallet yet, added first so the key
 * covers it (and taken off again if the key isn't made).
 */
export function useWalletKey() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const start = useMutation(trpc.integrations.startAltanaKey.mutationOptions())
  const granted = useMutation(trpc.integrations.altanaKeyGranted.mutationOptions())
  const revoked = useMutation(trpc.integrations.altanaKeyRevoked.mutationOptions())
  const addToken = useMutation(trpc.integrations.addAltanaToken.mutationOptions())
  const removeToken = useMutation(trpc.integrations.removeAltanaToken.mutationOptions())
  return async ({
    renew = false,
    chain,
    add,
  }: { renew?: boolean; chain?: AltanaChainKey; add?: { chain: string; address: string } } = {}): Promise<string[]> => {
    let added: { chain: AltanaChainKey; address: string } | undefined
    if (add) {
      const token = { chain: add.chain as AltanaChainKey, address: add.address }
      try {
        await addToken.mutateAsync(token)
        added = token
      } catch (error) {
        // Already there (added a moment ago, elsewhere): nothing to add.
        if (errorInfo(error).code !== "CONFLICT") throw error
      }
      await queryClient.invalidateQueries(trpc.integrations.altanaSettings.queryFilter())
      renew = true
    }
    const state = await queryClient.fetchQuery({ ...trpc.integrations.altanaKey.queryOptions(), staleTime: 0 })
    if (state.needs === null && !renew) return []
    try {
      const toGrant = await start.mutateAsync()
      let done: AltanaGrant
      try {
        done = await grantAltanaSession(toGrant, chain)
      } catch (error) {
        // Never granted: its secret goes, and the current key stays.
        await revoked.mutateAsync({ id: toGrant.id }).catch(() => undefined)
        throw passkeyError(error)
      }
      await granted.mutateAsync({ id: toGrant.id, transactionHash: done.transactionHash, chainIds: done.chainIds })
      added = undefined
      return done.skipped
    } finally {
      // The key wasn't made: the token added for it goes again.
      if (added) {
        await removeToken.mutateAsync(added).catch(() => undefined)
        await queryClient.invalidateQueries(trpc.integrations.altanaSettings.queryFilter())
      }
      await queryClient.invalidateQueries(trpc.integrations.altanaKey.queryFilter())
      await queryClient.invalidateQueries(trpc.integrations.altanaSpending.queryFilter())
    }
  }
}

/** Says which networks a key couldn't be set up on, and what they need. */
export function notOn(skipped: string[]) {
  if (skipped.length > 0) toast.add({ title: "Not set up on every network", description: skipped.join(" "), type: "warning" })
}

/** A cancelled passkey prompt, in words; Altana's own errors already say what to do. */
function passkeyError(error: unknown): Error {
  if (error instanceof ShownError) return error
  if (error instanceof Error && error.name === "NotAllowedError") return new ShownError("The passkey was cancelled.")
  // For the browser console: the words for the user stay plain.
  console.error(error)
  return new ShownError("The passkey didn't work. Try again.")
}

/** "No access", "See events, Add events", "Everything". */
function summary(all: AppPermission[], on: string[]): string {
  if (on.length === 0) return "No access"
  if (on.length === all.length) return "Everything"
  return all
    .filter((p) => on.includes(p.key))
    .map((p) => p.label)
    .join(", ")
}

/**
 * A collapsible card: who or what (avatar or app icon, name, what's on now),
 * opening onto a switch per permission. `on` is the permissions that are on;
 * for several agents at once, a permission is on when every one has it.
 */
export function PermissionsCard({
  integration,
  media,
  title,
  subtitle,
  on,
  saving = false,
  disabled = false,
  defaultOpen = false,
  onChange,
}: {
  integration: string
  media: React.ReactNode
  title: string
  /** Replaces the summary of what's on, e.g. "2 of 4 agents have access". */
  subtitle?: string
  on: string[]
  saving?: boolean
  disabled?: boolean
  defaultOpen?: boolean
  onChange: (key: string, on: boolean) => void
}) {
  const all = permissionsOfApp(integration)
  const id = React.useId()
  // A flat row of a list, divided by a line (as the AI providers are).
  return (
    <Collapsible defaultOpen={defaultOpen} className={ROW}>
      <CollapsibleTrigger className="group flex w-full items-center gap-3 rounded-lg px-2 py-3.5 text-left transition-colors hover:bg-secondary/60">
        {media}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate t-label text-g-1">{title}</span>
          <span className={cn("truncate t-meta", on.length ? "text-primary" : "text-g-3")}>
            {subtitle ?? summary(all, on)}
          </span>
        </span>
        {saving && <Spinner className="size-4 text-g-3" />}
        <ChevronDownIcon className="size-4 shrink-0 text-g-3 transition-transform duration-200 group-data-panel-open:rotate-180" />
      </CollapsibleTrigger>
      {/* Eases to its height (and fades) as it opens and closes. */}
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden opacity-100 transition-[height,opacity] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <ul className="flex flex-col gap-1 px-2 pb-3 sm:pl-14">
          {all.map((permission) => {
            const switchId = `${id}-${permission.key}`
            return (
              <li key={permission.key} className="flex items-center gap-3 py-2">
                <label htmlFor={switchId} className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="t-label text-g-1">{permission.label}</span>
                  <span className="t-meta text-g-3">{permission.description}</span>
                </label>
                <Switch
                  id={switchId}
                  checked={on.includes(permission.key)}
                  disabled={disabled || saving}
                  onCheckedChange={(checked) => onChange(permission.key, checked)}
                />
              </li>
            )
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * One agent's access to the apps on the user's account (Google Calendar, Gmail…),
 * for the agent's settings: a flat row per app, the ones it can use first,
 * then the others connected, then the rest. An app that isn't connected
 * links to connecting it.
 */
export function AgentAppsAccess({ agentId }: { agentId: string }) {
  const trpc = useTRPC()
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const { grants, permissionsOf, setPermission, isSaving } = useGrants()
  const live = APPS.filter((app) => LIVE_APPS[app.key])
  const rank = (key: string) =>
    permissionsOf(key, agentId).length ? 0 : connectionOf(key, connections.data) ? 1 : 2
  // Sorted once both have loaded, then kept: switching access off doesn't move the row away under you.
  const [order, setOrder] = React.useState<string[] | null>(null)
  if (!order && grants.isSuccess && connections.isSuccess)
    setOrder(live.map((a, i) => ({ key: a.key, rank: rank(a.key), i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((a) => a.key))
  const apps = order ? order.flatMap((key) => live.filter((a) => a.key === key)) : live

  return (
    <div className="-mx-2 flex flex-col">
      {apps.map((app) => {
        const integration = app.key as IntegrationKey
        const connection = connectionOf(app.key, connections.data)
        if (!connection) {
          return (
            <div key={app.key} className={cn(ROW, "flex items-center gap-3 px-2 py-3.5")}>
              <AppIcon appKey={app.key} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="t-label text-g-1">{app.name}</span>
                <span className="t-meta text-g-3">{connections.isPending ? "Checking…" : "Not connected"}</span>
              </span>
              {!connections.isPending && (
                <Button variant="secondary" size="sm" nativeButton={false} render={<Link href={`/apps/${app.key}`} />}>
                  Connect
                </Button>
              )}
            </div>
          )
        }
        return (
          <PermissionsCard
            key={app.key}
            integration={integration}
            media={<AppIcon appKey={app.key} />}
            title={app.name}
            on={permissionsOf(integration, agentId)}
            saving={isSaving(integration, agentId)}
            onChange={(key, on) => void setPermission(integration, [agentId], key, on)}
          />
        )
      })}
    </div>
  )
}
