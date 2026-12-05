import { Suspense } from "react"
import type { Metadata } from "next"

import { AgentProfile } from "@/components/agents/agent-profile"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { Prefetch } from "@/trpc/server"

export const metadata: Metadata = { title: "Agent profile · Makbots" }

export default function AgentDetailsPage({ params }: PageProps<"/agents/[agentId]/details">) {
  return (
    <Suspense fallback={<ConversationSkeleton />}>
      <AgentProfileRoute params={params} />
    </Suspense>
  )
}

async function AgentProfileRoute({ params }: Pick<PageProps<"/agents/[agentId]/details">, "params">) {
  const { agentId } = await params
  // The model picker loads each connected provider's models in the browser.
  return (
    <Prefetch queries={[]}>
      <AgentProfile key={agentId} agentId={agentId} />
    </Prefetch>
  )
}
