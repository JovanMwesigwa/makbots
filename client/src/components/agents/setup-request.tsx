"use client"

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { APPS, AppMark, appColor } from "@/components/apps/apps-catalog"
import { useConnectLimitless } from "@/components/apps/limitless-live"
import { PolymarketConnectForm } from "@/components/apps/prediction-live"
import { AIConnect, type ConnectStatus } from "@/components/kokonutui/ai-connect"
import { displayName } from "@/lib/agents"
import type { ApprovalOutput } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

type Decide = (approvalId: string, approved: boolean) => Promise<boolean>

/**
 * An agent asking the user to set up their account on an app that's
 * connected but not ready for what was asked (request_setup): live bets
 * need a Polymarket account (its Builder key) or a Limitless one. The
 * setup is right in the card; once it's done the request is approved and
 * the agent carries on. "Not now" turns it down.
 */
export function SetupRequest({
  approval,
  integration,
  agentName,
  agentAvatar,
  onDecide,
}: {
  approval: ApprovalOutput
  integration: string
  agentName: string
  agentAvatar: string | null
  onDecide: Decide
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const connectLimitless = useConnectLimitless()
  const app = APPS.find((a) => a.key === integration)
  const pending = approval.status === "pending"
  const approve = React.useCallback(async () => {
    await queryClient.invalidateQueries(trpc.predictions.venues.queryFilter())
    if (!(await onDecide(approval.approvalId, true))) throw new Error("Couldn't continue. Try again.")
  }, [queryClient, trpc, onDecide, approval.approvalId])

  if (!app) return null
  const why = approval.detail
    .split("\n")
    .find((l) => l.startsWith("Why: "))
    ?.slice("Why: ".length)
  const agent = displayName(agentName)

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

  const setup =
    integration === "polymarket"
      ? {
          heading: "Connect your Polymarket account to continue",
          message: why ?? `${agent} needs your Polymarket account to place live bets.`,
          // The form connects; connected, the card carries on by itself.
          settings: pending && <PolymarketConnectForm onConnected={() => void approve().catch(() => {})} />,
          action: "Continue",
          onConnect: approve,
        }
      : integration === "limitless"
        ? {
            heading: "Create your Limitless account to continue",
            message: `${why ?? `${agent} needs a Limitless account to place live bets.`} It's made for your Privy wallet, which signs every bet and holds the USDC on Base.`,
            settings: undefined,
            action: "Create Limitless account",
            onConnect: async () => {
              await connectLimitless()
              await approve()
            },
          }
        : {
            heading: `Set up ${app.name} to continue`,
            message: why ?? `${agent} needs your ${app.name} account set up.`,
            settings: undefined,
            action: "I've set it up",
            onConnect: approve,
          }

  return (
    <AIConnect
      agent={agent}
      agentLogo={<AgentAvatar name={agentName} avatar={agentAvatar} className="size-10" />}
      app={app.name}
      appLogo={<AppMark appKey={app.key} />}
      appColor={appColor(app.key)}
      reason={why ? why.charAt(0).toLowerCase() + why.slice(1).replace(/\.$/, "") : ""}
      scopes={[]}
      running={`Setting up ${app.name}`}
      done={`Set up ${app.name}`}
      status={status}
      error={approval.status === "expired" ? "Nobody set it up in time" : approval.error}
      onConnect={setup.onConnect}
      onSkip={pending ? () => void onDecide(approval.approvalId, false) : undefined}
      heading={setup.heading}
      message={setup.message}
      action={setup.action}
      settings={setup.settings}
    />
  )
}
