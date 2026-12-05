import { Suspense } from "react"
import type { Metadata } from "next"

import { AgentChat } from "@/components/agents/agent-chat"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"

export const metadata: Metadata = { title: "Agent · Makbots" }

// params are read inside Suspense so navigation stays instant.
export default function AgentPage({ params }: PageProps<"/agents/[agentId]">) {
  return (
    <Suspense fallback={<ConversationSkeleton />}>
      <AgentRoute params={params} />
    </Suspense>
  )
}

async function AgentRoute({ params }: Pick<PageProps<"/agents/[agentId]">, "params">) {
  const { agentId } = await params
  // key: fresh state per agent.
  return <AgentChat key={agentId} agentId={agentId} />
}
