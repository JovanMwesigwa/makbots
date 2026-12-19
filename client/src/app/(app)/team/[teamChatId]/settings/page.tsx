import { Suspense } from "react"
import type { Metadata } from "next"

import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { TeamChatSettings } from "@/components/team/team-chat-settings"

export const metadata: Metadata = { title: "Group settings · Makbots" }

export default function GroupSettingsPage({ params }: PageProps<"/team/[teamChatId]/settings">) {
  return (
    <Suspense fallback={<ConversationSkeleton />}>
      <GroupSettingsRoute params={params} />
    </Suspense>
  )
}

async function GroupSettingsRoute({ params }: Pick<PageProps<"/team/[teamChatId]/settings">, "params">) {
  const { teamChatId } = await params
  return <TeamChatSettings teamChatId={teamChatId} />
}
