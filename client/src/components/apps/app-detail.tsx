"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckIcon, ChevronLeftIcon, CopyIcon, PlusIcon, SearchIcon, ShieldCheckIcon, UsersIcon } from "lucide-react"

import { PermissionsCard, useGrants, type IntegrationKey } from "@/components/apps/agent-access"
import { AltanaSettingsPanel } from "@/components/apps/altana-settings"
import { PrivyKeysForm, PrivyWalletPanel } from "@/components/apps/privy-settings"
import { ALTANA_ON, ALTANA_ONLY_CHAINS, APPS, AppIcon, CATEGORIES, LIVE_APPS, PROVIDER_NAMES, connectionOf, walletBrand } from "@/components/apps/apps-catalog"
import { ChainLogo } from "@/components/apps/crypto-logos"
import { leaveFor, useConnectApp } from "@/components/apps/use-connect-app"
import { OrdersCenter } from "@/components/apps/orders-center"
import { PerpsCenter } from "@/components/apps/perps"
import { BetsCenter, PREDICTION_VENUES, PredictionCenter } from "@/components/apps/prediction-center"
import { SchedulesCenter } from "@/components/apps/schedules-center"
import { StrategiesCenter } from "@/components/apps/strategies-center"
import { SlackSetup } from "@/components/apps/slack-setup"
import { TelegramSetup } from "@/components/apps/telegram-setup"
import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, AppInfo, Connection } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/**
 * One app: what agents can do with it, the account it's connected as, and
 * which agents can use it, and how much (the user's grants).
 */
export function AppDetail({ appKey }: { appKey: string }) {
  const app = APPS.find((a) => a.key === appKey)
  const workspace = useWorkspace()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  const fade = useAnimation("fade")
  const connections = useQuery(trpc.integrations.list.queryOptions())
  // Telegram: the user's own bot, set up here.
  const telegram = useQuery({
    ...trpc.telegram.status.queryOptions({ organisationId: workspace.organisation.id }),
    enabled: appKey === "telegram",
  })

  const provider = LIVE_APPS[appKey]?.provider
  const connection = connectionOf(appKey, connections.data)
  /** The account, whichever apps it's been granted for (disconnecting removes them all). */
  const account = provider ? connections.data?.find((c) => c.provider === provider) : undefined
  const sameAccount = APPS.filter((a) => LIVE_APPS[a.key]?.provider === provider && connectionOf(a.key, connections.data))

  const providerName = provider ? PROVIDER_NAMES[provider] : "the"
  /** The wallet: made here, not signed in to; its account is an address. */
  const isWallet = provider === "privy" || provider === "altana"
  /** An app that comes with another's account (Privy Bridge, Uniswap): set up and managed there. */
  const host = app?.runsOn
  const hostName = host ? walletBrand(host).name : ""
  const copyAddress = async () => {
    if (!connection) return
    try {
      await navigator.clipboard.writeText(connection.accountEmail)
      toast.add({ title: "Address copied", type: "success" })
    } catch {
      toast.add({ title: "Couldn't copy the address", type: "error" })
    }
  }
  const connectApp = useConnectApp()
  /** Waits while the page leaves for the sign-in page. */
  const [leaving, setLeaving] = React.useState(false)
  const connect = async () => {
    setLeaving(true)
    try {
      await leaveFor((await connectApp.start(appKey)).url)
      setLeaving(false)
    } catch (error) {
      setLeaving(false)
      toast.add({ title: `Couldn't open ${providerName}`, description: errorInfo(error).message, type: "error" })
    }
  }
  const disconnect = useMutation(
    trpc.integrations.disconnect.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.integrations.list.queryFilter())
        toast.add({ title: `${app?.name ?? "App"} disconnected`, type: "success" })
        router.push("/apps")
      },
      onError: (error) => toast.add({ title: "Couldn't disconnect", description: errorInfo(error).message, type: "error" }),
    }),
  )

  if (!app) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 px-4 py-10 md:px-8">
        <BackLink />
        <p className="t-side text-g-2">There&apos;s no app called “{appKey}”.</p>
      </div>
    )
  }

  const category = CATEGORIES.find((c) => c.id === app.category)?.label
  const status = app.builtIn
    ? { label: "Built in", on: true }
    : app.setup
      ? telegram.data
        ? { label: telegram.data.paired ? "Connected" : "Waiting to pair", on: telegram.data.paired }
        : { label: telegram.isPending ? "Checking…" : "Not connected", on: false }
      : connection
      ? { label: "Connected", on: true }
      : { label: connections.isPending ? "Checking…" : "Not connected", on: false }

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-6 pb-16 md:px-8">
          <BackLink />

          <header className="flex items-center gap-4">
            <AppIcon appKey={app.key} tile className="size-12 [&_svg]:size-6" />
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="t-title text-g-1">{app.name}</h1>
              <p className="flex flex-wrap items-center gap-x-2 t-side text-g-2">
                {category}
                <span className="flex items-center gap-1.5">
                  <span aria-hidden="true" className={cn("size-2 rounded-full", status.on ? "bg-emerald-500" : "bg-g-4/60")} />
                  {status.label}
                </span>
              </p>
            </div>
          </header>

          <section className="flex flex-col gap-3">
            <p className="t-side text-g-1">{app.description}</p>
            {(app.capabilities?.length || app.safeguard) && (
              <ul className="flex flex-col gap-2.5">
                {app.capabilities?.map((line) => (
                  <li key={line} className="flex items-start gap-3 t-side text-g-2">
                    <CheckIcon className="mt-0.5 size-4 shrink-0 text-g-3" />
                    {line}
                  </li>
                ))}
                {app.safeguard && (
                  <li className="flex items-start gap-3 t-side text-g-2">
                    <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-g-3" />
                    {app.safeguard}
                  </li>
                )}
              </ul>
            )}
          </section>

          <Networks appKey={app.key} />

          {app.wallets ? (
            <WalletsUsed app={app} connections={connections.data} />
          ) : provider && appKey !== "slack" && (
            <section className="flex flex-col gap-3" aria-labelledby="account">
              <h2 id="account" className="t-label text-g-1">
                Account
              </h2>
              <div className="flex flex-wrap items-center gap-4 border-b border-border/60 pb-5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span
                    className={cn("t-label text-g-1", isWallet && connection && "break-all")}
                    title={isWallet ? connection?.accountEmail : undefined}
                  >
                    {connection
                      ? isWallet
                        ? provider === "altana"
                          ? `${connection.accountEmail.slice(0, 6)}…${connection.accountEmail.slice(-4)}`
                          : connection.accountEmail
                        : `Connected as ${connection.accountEmail}`
                      : isWallet
                        ? "No wallet yet"
                        : "Not connected"}
                  </span>
                  <span className="t-side text-g-3">
                    {isWallet
                      ? connection
                        ? host
                          ? `Uses your ${hostName} wallet: nothing else to set up.`
                          : provider === "altana"
                            ? "Same address on every network"
                            : "Your wallet in your own Privy app. The same address on every network: send to it to fund it. Every agent you allow uses this same wallet."
                        : host
                          ? `${app.name} uses your ${hostName} wallet. Set that up first.`
                          : provider === "altana"
                            ? "One wallet for all your agents, secured by your passkey"
                            : "Connect your own Privy app so agents can hold and send money. The wallet stays in your Privy app, not with makbots."
                      : connection
                        ? "Your own account. Each person connects theirs: agents use the account of whoever they're working for."
                        : account
                          ? `Your ${providerName} account (${account.accountEmail}) is connected, but not for ${app.name} yet: ${providerName} asks you to allow it.`
                          : `Connect your ${providerName} account ${app.connectReason ?? "so agents can use it"}.`}
                  </span>
                </div>
                {host && (connection || provider === "privy") ? (
                  <Button
                    variant={connection ? "secondary" : "default"}
                    nativeButton={false}
                    render={<Link href={`/apps/${host}`} />}
                  >
                    {connection ? `Open ${hostName} wallet` : `Set up ${hostName} wallet`}
                  </Button>
                ) : isWallet && connection ? (
                  <Button variant="secondary" onClick={() => void copyAddress()}>
                    <CopyIcon data-icon="inline-start" />
                    Copy address
                  </Button>
                ) : connection?.manageUrl ? (
                  <Button variant="secondary" nativeButton={false} render={<a href={connection.manageUrl} />}>
                    Choose repositories
                  </Button>
                ) : provider === "privy" ? null : (
                  <Button
                    variant={connection ? "secondary" : "default"}
                    disabled={leaving || connectApp.isPending || connections.isPending}
                    onClick={() => void connect()}
                  >
                    {leaving ? <Spinner data-icon="inline-start" /> : !connection && <PlusIcon data-icon="inline-start" />}
                    {connection ? "Change access" : provider === "altana" ? "Create with passkey" : isWallet ? "Create wallet" : "Connect"}
                  </Button>
                )}
              </div>
              {appKey === "altana" && connection && (
                <div className="pt-3">
                  <AltanaSettingsPanel />
                </div>
              )}
              {appKey === "wallet" && !connections.isPending && (
                <div className="pt-3">{connection ? <PrivyWalletPanel /> : <PrivyKeysForm />}</div>
              )}
            </section>
          )}

          {app.key === "schedules" ? (
            <SchedulesCenter />
          ) : app.key === "trading_strategies" ? (
            <StrategiesCenter />
          ) : app.key === "prediction_bets" ? (
            <BetsCenter />
          ) : app.key === "telegram" ? (
            <TelegramSetup />
          ) : (
            <>
              {app.key === "slack" && <SlackSetup />}
              {app.key === "cow" && <OrdersCenter />}
              {app.key === "hyperliquid" && <PerpsCenter connected={!!connection} />}
              {PREDICTION_VENUES.has(app.key) && (
                <PredictionCenter venue={app.key} venueName={app.name} connected={!!connection} />
              )}
              <GrantAccess
                integration={app.key as IntegrationKey}
                appName={app.name}
                connected={!!connection}
                agents={workspace.agents}
              />
            </>
          )}


        </div>
      </div>

      <footer className="border-t border-border/60">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 py-4 md:px-8">
          <Button nativeButton={false} render={<Link href="/apps" />}>
            Done
          </Button>
          {/* Altana's wallet is deleted under its settings; an app on another's account goes with it. */}
          {/* Slack is disconnected under its own setup. */}
          {connection && provider !== "altana" && provider !== "slack" && !host && (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="secondary" disabled={disconnect.isPending} />}>
                {disconnect.isPending && <Spinner data-icon="inline-start" />}
                Disconnect
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{isWallet ? "Disconnect the wallet?" : `Disconnect ${connection.accountEmail}?`}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {provider === "privy" ? (
                      "Agents lose the wallet at once, and makbots deletes your Privy keys. The wallet and its money stay in your Privy app: connecting it again brings back the same one."
                    ) : isWallet ? (
                      "Agents lose the wallet at once. The wallet and its money stay yours: connecting again brings back the same one."
                    ) : (
                      <>
                        This disconnects your {providerName} account, so agents lose{" "}
                        {sameAccount.map((a) => a.name).join(" and ") || app.name} at once, and {providerName} revokes it.
                        Nothing already done changes, and you can connect again any time.
                      </>
                    )}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep it</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={() => provider && disconnect.mutate({ provider })}>
                    Disconnect
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </footer>
    </div>
  )
}

/**
 * Which agents may use the user's own account for this app, and for what: a
 * card per agent that opens onto a switch per permission, and one for all
 * agents at once. Only the user's account: teammates choose for theirs.
 */
function GrantAccess({
  integration,
  appName,
  connected,
  agents,
}: {
  integration: IntegrationKey
  appName: string
  connected: boolean
  agents: Agent[]
}) {
  const { permissionsOf, setPermission, isSaving } = useGrants()
  const [query, setQuery] = React.useState("")
  const each = agents.map((a) => permissionsOf(integration, a.id))
  const count = each.filter((p) => p.length > 0).length
  // On for "all agents" when every agent has it.
  const everyone = each.length ? each.reduce((common, p) => common.filter((k) => p.includes(k))) : []
  const q = query.trim().toLowerCase()
  const shown = q ? agents.filter((a) => `${a.name} ${a.role}`.toLowerCase().includes(q)) : agents

  return (
    <section className="flex flex-col gap-3" aria-labelledby="agent-access">
      <div className="flex flex-col gap-1">
        <h2 id="agent-access" className="t-label text-g-1">
          Agents who can use it
        </h2>
        <p className="t-side text-g-3">
          {connected
            ? `On your ${appName}. Your teammates choose for their own. Changes still ask you first.`
            : `Connect ${appName} above, then choose what each agent can do.`}
        </p>
      </div>
      <InputGroup className="h-10">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an agent" aria-label="Find an agent" />
      </InputGroup>

      <div className="-mx-2 flex flex-col">
        {!q && agents.length > 1 && (
          <PermissionsCard
            integration={integration}
            media={
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <UsersIcon className="size-4" />
              </span>
            }
            title="All agents"
            subtitle={`${count} of ${agents.length} can use ${appName}`}
            on={everyone}
            saving={agents.some((a) => isSaving(integration, a.id))}
            disabled={!connected}
            onChange={(key, on) => void setPermission(integration, agents.map((a) => a.id), key, on)}
          />
        )}
        {shown.map((agent) => (
          <PermissionsCard
            key={agent.id}
            integration={integration}
            media={<AgentAvatar name={agent.name} avatar={agent.avatar} className="size-9" />}
            title={displayName(agent.name)}
            on={permissionsOf(integration, agent.id)}
            saving={isSaving(integration, agent.id)}
            disabled={!connected}
            onChange={(key, on) => void setPermission(integration, [agent.id], key, on)}
          />
        ))}
      </div>
      {agents.length === 0 && <p className="py-6 text-center t-side text-g-3">No agents yet.</p>}
      {agents.length > 0 && shown.length === 0 && (
        <p className="py-6 text-center t-side text-g-3">No agent matches “{query.trim()}”.</p>
      )}
    </section>
  )
}

/**
 * Where a dapp runs: its networks, as the backend defines them (its
 * deployments), mainnets first. Nothing for an app without networks.
 */
function Networks({ appKey }: { appKey: string }) {
  const trpc = useTRPC()
  const apps = useQuery({ ...trpc.integrations.apps.queryOptions(), staleTime: Infinity })
  const chains = apps.data?.find((a) => a.key === appKey)?.chains?.filter((c) => ALTANA_ON || !ALTANA_ONLY_CHAINS.has(c.key))
  if (!chains?.length) return null
  const sorted = [...chains].sort((a, b) => Number(b.mainnet) - Number(a.mainnet))
  return (
    <section className="flex flex-col gap-3" aria-labelledby="networks">
      <h2 id="networks" className="t-label text-g-1">
        Networks
      </h2>
      <ul className="flex flex-wrap gap-2">
        {sorted.map((c) => (
          <NetworkChip key={c.key} chain={c} />
        ))}
      </ul>
    </section>
  )
}

/**
 * The wallets an app comes with, when it works with more than one (Relay:
 * Altana's or Privy's): each one, set up or not, and where to open it.
 */
function WalletsUsed({ app, connections }: { app: { name: string; wallets?: string[] }; connections: Connection[] | undefined }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="wallets">
      <h2 id="wallets" className="t-label text-g-1">
        Wallets
      </h2>
      <p className="t-side text-g-3">
        {app.name} works from whichever of these wallets is on the network: nothing else to set up.
      </p>
      <ul className="flex flex-col">
        {(app.wallets ?? []).filter((key) => ALTANA_ON || key !== "altana").map((key) => {
          const brand = walletBrand(key)
          const live = LIVE_APPS[key]
          const connected = live && connections?.some((c) => c.provider === live.provider)
          return (
            <li key={key} className="flex items-center gap-3 border-border/60 py-3 not-last:border-b">
              <AppIcon appKey={brand.appKey} tile className="size-8 [&_svg]:size-4" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="t-label text-g-1">{brand.name} wallet</span>
                <span className="t-side text-g-3">{connected ? "Set up" : "Not set up yet"}</span>
              </div>
              <Button variant="secondary" size="sm" nativeButton={false} render={<Link href={`/apps/${key}`} />}>
                {connected ? "Open" : "Set up"}
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function NetworkChip({ chain }: { chain: NonNullable<AppInfo["chains"]>[number] }) {
  return (
    <li className="flex items-center gap-2 rounded-full bg-foreground/4 py-1 pr-3 pl-1 ring-1 ring-border/50">
      <ChainLogo family={chain.family} className="size-5" />
      <span className="t-side text-g-1">{chain.name}</span>
      {!chain.mainnet && <span className="rounded-full bg-foreground/5 px-1.5 text-[10.5px] text-g-3">Testnet</span>}
    </li>
  )
}

function BackLink() {
  return (
    <Link href="/apps" className="-ml-1 flex w-fit items-center gap-1.5 rounded-md px-1 t-label text-g-2 transition-colors hover:text-g-1">
      <ChevronLeftIcon className="size-4" />
      Back
    </Link>
  )
}
