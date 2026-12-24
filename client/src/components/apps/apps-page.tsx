"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { PlusIcon, SearchIcon } from "lucide-react"

import {
  APPS,
  AppIcon,
  CATEGORIES,
  DAPPS,
  dappsFirst,
  LIVE_APPS,
  connectionOf,
  listed,
  type AppCategory,
  type AppInfo,
} from "@/components/apps/apps-catalog"
import { useWorkspace } from "@/components/agents/use-workspace"
import { PlaybooksCenter } from "@/components/apps/playbooks-center"
import { leaveFor, takeReturn, useConnectApp } from "@/components/apps/use-connect-app"
import { Button } from "@/components/ui/button"
import { PaperTabs } from "@/components/ui/paper-tabs"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * The apps agents can use, only ones that work: a chip per category to
 * narrow them, what's connected (as you, and how many agents use it), then
 * the ones you can connect, by category.
 */
export function AppsPage() {
  const { agents, organisation } = useWorkspace()
  const trpc = useTRPC()
  const router = useRouter()
  const fade = useAnimation("fade")
  const [query, setQuery] = React.useState("")
  // Linked straight to Playbooks (?tab=playbooks, from an agent's playbooks panel).
  const params = useSearchParams()
  const [category, setCategory] = React.useState<AppCategory | typeof DAPPS.id | "all" | "playbooks">(() =>
    params.get("tab") === "playbooks" ? "playbooks" : "all",
  )
  const connections = useQuery(trpc.integrations.list.queryOptions())

  const connectApp = useConnectApp()
  /** The app being connected (its button waits while the page leaves). */
  const [connecting, setConnecting] = React.useState<string>()
  const connect = async (app: AppInfo) => {
    setConnecting(app.key)
    try {
      await leaveFor((await connectApp.start(app.key)).url)
      setConnecting(undefined)
    } catch (error) {
      setConnecting(undefined)
      toast.add({ title: `Couldn't connect ${app.name}`, description: errorInfo(error).message, type: "error" })
    }
  }

  // Back from the account's sign-in page: say how it went, then tidy the URL.
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const done = params.get("connected")
    const failed = params.get("connect_error")
    if (!done && !failed) return
    // Started from a chat, and the app's site sent us here: back to the chat.
    const back = takeReturn()
    if (back && back !== "/apps") {
      const url = new URL(back, window.location.origin)
      for (const [key, value] of params) url.searchParams.set(key, value)
      router.replace(`${url.pathname}${url.search}`)
      return
    }
    const name = APPS.find((a) => a.key === done)?.name ?? "App"
    if (done) toast.add({ title: `${name} connected`, description: "Give your agents access to it below.", type: "success" })
    else toast.add({ title: "It isn't connected", description: failed, type: "error" })
    router.replace("/apps")
  }, [router])

  const telegram = useQuery(trpc.telegram.status.queryOptions({ organisationId: organisation.id }))
  /** The apps the user has connected, and the ones built in. */
  const connected = new Set(
    APPS.filter(
      (app) => app.builtIn || connectionOf(app.key, connections.data) || (app.key === "telegram" && telegram.data),
    ).map((app) => app.key),
  )

  const q = query.trim().toLowerCase()
  const shown = dappsFirst(
    APPS.filter(
      (app) =>
        listed(app) &&
        category !== "playbooks" &&
        (category === "all" ||
          app.category === category ||
          app.alsoIn?.some((c) => c === category) ||
          (category === DAPPS.id && app.dapp)) &&
        (!q || `${app.name} ${app.description}`.toLowerCase().includes(q)),
    ),
  )
  const grants = useQuery(trpc.integrations.grants.queryOptions())
  // The agents the user has given access to the app.
  const usersOf = (key: string) =>
    agents.filter((a) => grants.data?.some((g) => g.integration === key && g.agentId === a.id)).length
  const connectedApps = shown.filter((a) => connected.has(a.key))
  const available = shown.filter((a) => !connected.has(a.key))
  /** The categories with apps, for the chips: dApps first. */
  const categories = CATEGORIES.filter((c) => APPS.some((a) => a.category === c.id || a.alsoIn?.includes(c.id)))
  /**
   * The sections of apps to connect: dApps on top, then each category's
   * others (a dApp is listed once, under dApps).
   */
  const sections = [
    { ...DAPPS, apps: available.filter((app) => app.dapp) },
    ...categories.map((c) => ({ ...c, apps: available.filter((app) => !app.dapp && app.category === c.id) })),
  ]

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 pt-4 pb-16 md:px-8 md:pt-6">
          <header className="flex flex-wrap items-center gap-3">
            <SidebarTrigger className="md:hidden" />
            <h1 className="t-title text-g-1">Apps</h1>
            <InputGroup className="ml-auto w-full sm:w-72">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={category === "playbooks" ? "Search playbooks" : "Search apps"}
                aria-label={category === "playbooks" ? "Search playbooks" : "Search apps"}
              />
            </InputGroup>
          </header>

          <nav aria-label="Categories" className="flex min-w-0">
            <PaperTabs
              label="Categories"
              tabs={[
                { id: "all" as const, label: "All" },
                ...(APPS.some((a) => a.dapp) ? [DAPPS] : []),
                ...categories,
                { id: "playbooks" as const, label: "Playbooks" },
              ].map((c) => ({ value: c.id, label: c.label }))}
              value={category}
              onValueChange={setCategory}
            />
          </nav>

          {category === "playbooks" && <PlaybooksCenter query={query} />}

          {connectedApps.length > 0 && (
            <section className="flex flex-col gap-3" aria-labelledby="connected">
              <h2 id="connected" className="flex items-baseline gap-2 t-label text-g-1">
                Connected <span className="t-meta text-g-3 tabular-nums">{connectedApps.length}</span>
              </h2>
              <AppList>
                {connectedApps.map((app, index) => (
                  <AppRow
                    key={app.key}
                    app={app}
                    index={index}
                    status={
                      app.key === "telegram" && telegram.data
                        ? telegram.data.paired
                          ? `${displayName(telegram.data.agent.name)} answers @${telegram.data.botUsername}`
                          : "Waiting to pair"
                        : app.builtIn || LIVE_APPS[app.key]?.provider === "altana"
                          ? undefined
                          : agentsLine(usersOf(app.key))
                    }
                    action={
                      <Button variant="secondary" nativeButton={false} render={<Link href={`/apps/${app.key}`} />}>
                        {app.builtIn ? "Open" : "Manage"}
                      </Button>
                    }
                  />
                ))}
              </AppList>
            </section>
          )}

          {sections
            .filter((c) => c.apps.length > 0)
            .map((c) => (
              <section key={c.id} className="flex flex-col gap-3" aria-labelledby={`category-${c.id}`}>
                <h2 id={`category-${c.id}`} className="t-label text-g-1">
                  {c.label}
                </h2>
                <AppList>
                  {c.apps.map((app, index) => (
                    <AppRow
                      key={app.key}
                      app={app}
                      index={index}
                      action={
                        // Set up on its page: its own setup, or a wallet to choose (Relay).
                        app.setup || app.wallets ? (
                          <Button variant="secondary" nativeButton={false} render={<Link href={`/apps/${app.key}`} />}>
                            <PlusIcon data-icon="inline-start" />
                            Set up
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            disabled={!!connecting || connections.isPending}
                            onClick={() => void connect(app)}
                          >
                            {connecting === app.key ? <Spinner data-icon="inline-start" /> : <PlusIcon data-icon="inline-start" />}
                            {LIVE_APPS[app.key]?.provider === "altana" ? "Create wallet" : "Connect"}
                          </Button>
                        )
                      }
                    />
                  ))}
                </AppList>
              </section>
            ))}

          {shown.length === 0 && category !== "playbooks" && (
            <p className="py-16 text-center t-side text-g-3">
              {q ? `No apps match “${query.trim()}”.` : "No apps here yet."}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/** "3 agents" can use it (nothing when none). */
function agentsLine(users: number): string | undefined {
  return users > 0 ? `${users} ${users === 1 ? "agent" : "agents"}` : undefined
}

/** A glass card holding app rows. */
function AppList({ children }: { children: React.ReactNode }) {
  return (
    <ul className="glass-card flex flex-col gap-1 rounded-(--g-r-2xl) border border-border p-2 shadow-xs">{children}</ul>
  )
}

function AppRow({
  app,
  index,
  status,
  action,
}: {
  app: AppInfo
  index: number
  status?: string
  action?: React.ReactNode
}) {
  const rise = useAnimation("rise", { index })
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-(--g-r-xl) px-3 py-3 transition-colors hover:bg-(--g-well) sm:flex-nowrap"
      {...rise}
    >
      <AppIcon appKey={app.key} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="t-label text-g-1">{app.name}</span>
        <span className="t-meta text-g-3 sm:truncate" title={app.description}>
          {app.description}
        </span>
      </div>
      <div className="ml-12 flex min-w-0 shrink-0 items-center gap-3 sm:ml-0">
        {status && <span className="max-w-72 truncate t-meta text-g-3">{status}</span>}
        {action}
      </div>
    </li>
  )
}
