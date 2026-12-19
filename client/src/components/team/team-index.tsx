"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { useTeamChats } from "@/components/team/use-team-chat"

/** /team: on to the first group chat (made the first time), or why there's none. */
export function TeamIndex() {
  const router = useRouter()
  const { chats, query } = useTeamChats()
  const first = chats[0]?.id
  React.useEffect(() => {
    if (first) router.replace(`/team/${first}`)
  }, [first, router])
  if (query.isPending || first) return <ConversationSkeleton />
  return (
    <div className="flex h-full items-center justify-center p-6 text-center t-side text-g-3">
      Hire an agent to start a team chat.
    </div>
  )
}
