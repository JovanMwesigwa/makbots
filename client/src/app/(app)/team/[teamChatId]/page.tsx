import { Suspense } from "react"
import type { Metadata } from "next"

import { ChatSplit } from "@/components/agents/chat-split"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { teamKey } from "@/lib/team-key"

export const metadata: Metadata = { title: "Group chat · Makbots" }

// params are read inside Suspense so navigation stays instant.
export default function GroupPage({ params }: PageProps<"/team/[teamChatId]">) {
  return (
    <Suspense fallback={<ConversationSkeleton />}>
      <GroupRoute params={params} />
    </Suspense>
  )
}

async function GroupRoute({ params }: Pick<PageProps<"/team/[teamChatId]">, "params">) {
  const { teamChatId } = await params
  return <ChatSplit main={teamKey(teamChatId)} />
}
