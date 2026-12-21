import { Suspense } from "react"
import type { Metadata } from "next"

import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { TeamChatSettings } from "@/components/team/team-chat-settings"

export const metadata: Metadata = { title: "Create a group · Makbots" }

export default function NewGroupPage() {
  return (
    <Suspense fallback={<ConversationSkeleton />}>
      <TeamChatSettings />
    </Suspense>
  )
}
