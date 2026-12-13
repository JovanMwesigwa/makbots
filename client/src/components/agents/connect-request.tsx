"use client"

import * as React from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { AltanaChainPicker, familiesWith, pickedNetworks, type ChainMode } from "@/components/apps/altana-chain-picker"
import { APPS, AppMark, LIVE_APPS, appColor, connectionOf } from "@/components/apps/apps-catalog"
import { leaveFor, useConnectApp } from "@/components/apps/use-connect-app"
import { AIConnect, type ConnectStatus } from "@/components/kokonutui/ai-connect"
import { displayName } from "@/lib/agents"
import type { ApprovalOutput } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

type Decide = (approvalId: string, approved: boolean) => Promise<boolean>

/**
 * An agent asking the user to connect an app they haven't yet
 * (request_connect), as a card in the chat: "Continue with Gmail" goes to
 * the account's sign-in page (Google's, GitHub's) and comes back to this chat, where connecting
 * approves the request, so the agent gets the access it asked for and
 * carries on. "Not now" turns it down. Already connected meanwhile (on the
 * Apps page, say): the button just approves.
 */
export function ConnectRequest({
  approval,
  integration,
  agentName,
  agentAvatar,
  returnTo,
  onDecide,
  repos = false,
}: {
  approval: ApprovalOutput
  /** The app's key, from the agent's call ("gmail"). */
  integration: string
  agentName: string
  agentAvatar: string | null
  /** This chat, to come back to from the consent screen ("/agents/…?c=…"). */
  returnTo: string
  onDecide: Decide
  /** Choosing which repositories makbots may see (github_choose_repos), not connecting. */
  repos?: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const app = APPS.find((a) => a.key === integration)
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const connectApp = useConnectApp()
  const pending = approval.status === "pending"
  const wallet = !repos && LIVE_APPS[integration]?.provider === "altana"
  /** A new Altana wallet's chains: mainnets of every chain, unless changed. */
  const [chains, setChains] = React.useState<{ mode: ChainMode; families: string[] }>(() => ({
    mode: "mainnet",
    families: familiesWith("mainnet"),
  }))

  // Back from the consent screen: connected approves the request (once);
  // an error shows on the card. Either way the URL is tidied.
  const handled = React.useRef(false)
  const connected = params.get("connected")
  const failed = params.get("connect_error")
  // Kept once the URL is tidied.
  const [connectError] = React.useState(() => (pending && failed) || undefined)
  React.useEffect(() => {
    if (!pending || handled.current || (connected !== integration && !failed)) return
    handled.current = true
    const rest = new URLSearchParams(params)
    rest.delete("connected")
    rest.delete("connect_error")
    router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false })
    if (!failed) {
      void queryClient.invalidateQueries(trpc.integrations.list.queryFilter())
      void onDecide(approval.approvalId, true)
    }
  }, [pending, connected, failed, integration, params, pathname, router, queryClient, trpc, onDecide, approval.approvalId])

  if (!app) return null
  const lines = approval.detail.split("\n")
  const why = lines.find((l) => l.startsWith("Why: "))?.slice("Why: ".length)
  const asked = (lines[0] ?? "").split(", ").filter(Boolean)
  // What it asks for, and the rest of the app's permissions it doesn't.
  const scopes = [
    ...asked.map((label) => ({ label })),
    ...(app.permissions ?? []).filter((p) => !asked.includes(p.label)).map((p) => ({ label: p.label, denied: true })),
  ]

  const status: ConnectStatus = (() => {
    switch (approval.status) {
      case "pending":
        return "needs-access"
      case "denied":
        return "skipped"
      case "expired":
        return "error"
      case "approved":
        if (approval.error) return "error"
        return approval.result === undefined ? "running" : "done"
    }
  })()

  const connect = async () => {
    if (repos) {
      // The page leaves (the button keeps waiting), or, in the desktop app, the browser opens.
      await leaveFor((await connectApp.chooseRepos(returnTo)).url)
      return
    }
    const already = connectionOf(integration, connections.data)
    if (already) {
      if (!(await onDecide(approval.approvalId, true))) throw new Error("Couldn't continue. Try again.")
      return
    }
    const altanaChains = wallet ? pickedNetworks(chains.mode, chains.families) : undefined
    if (altanaChains?.length === 0) throw new Error("Pick at least one chain.")
    const { url } = await connectApp.start(integration, returnTo, { altanaChains })
    // The page leaves (the button keeps waiting), or, in the desktop app, the browser opens.
    await leaveFor(url)
  }

  return (
    <AIConnect
      agent={displayName(agentName)}
      agentLogo={<AgentAvatar name={agentName} avatar={agentAvatar} className="size-10" />}
      app={app.name}
      appLogo={<AppMark appKey={app.key} />}
      appColor={appColor(app.key)}
      // Finishing "<agent> needs access …".
      reason={why ? why.charAt(0).toLowerCase() + why.slice(1).replace(/\.$/, "") : (app.connectReason ?? "")}
      scopes={scopes}
      running={`Connecting ${app.name}`}
      done={`Connected ${app.name}`}
      status={status}
      error={approval.status === "expired" ? "Nobody connected it in time" : approval.error}
      connectError={connectError}
      onConnect={connect}
      onSkip={pending ? () => void onDecide(approval.approvalId, false) : undefined}
      {...(repos && {
        running: "Looking at your repositories",
        done: "Saw your repositories",
        heading: "Choose repositories to continue",
        message: `${displayName(agentName)} can't see any of your repositories yet. Pick the ones it may read.`,
        action: `Choose on ${app.name}`,
      })}
      {...(wallet && {
          // Already made meanwhile: nothing to choose, the button just carries on.
          settings: !connectionOf(integration, connections.data) && (
            <AltanaChainPicker
              mode={chains.mode}
              families={chains.families}
              onChange={(mode, families) => setChains({ mode, families })}
            />
          ),
          running: "Creating your wallet",
          done: "Created your wallet",
          heading: "Create a wallet to continue",
          message: `${displayName(agentName)} needs a wallet to hold and send money. Your passkey secures it.`,
          action: "Create with passkey",
        })}
      {...(!repos &&
        LIVE_APPS[integration]?.provider === "privy" && {
          running: "Opening Privy wallet",
          done: "Connected your Privy wallet",
          heading: "Connect a Privy wallet to continue",
          message: `${displayName(agentName)} needs a wallet to hold and send money. It lives in your own Privy app: you'll enter its keys.`,
          action: "Connect Privy",
        })}
    />
  )
}
