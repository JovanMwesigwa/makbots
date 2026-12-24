"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { useWorkspace } from "@/components/agents/use-workspace"
import { CreateGroupButton } from "@/components/team/create-group-button"
import { useTeamChats } from "@/components/team/use-team-chat"

/** Ask, on /team or a group's page, to open the new-trade form beside the chat (once; see TeamChat). */
export const START_TRADE = "trade=new"

/** /team: on to the first group chat (made the first time), or why there's none. */
export function TeamIndex() {
  const router = useRouter()
  const { agents } = useWorkspace()
  const { chats, query } = useTeamChats()
  const first = chats[0]?.id
  React.useEffect(() => {
    // What was asked (?trade=new) goes along.
    if (first) router.replace(`/team/${first}${window.location.search}`)
  }, [first, router])
  if (query.isPending || first) return <ConversationSkeleton />
  // They deleted every group.
  if (agents.length)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="t-side text-g-3">No group chats. Make one with the agents you want in it.</p>
        <CreateGroupButton className="h-10" />
      </div>
    )
  return (
    <div className="flex h-full items-center justify-center p-6 text-center t-side text-g-3">
      Hire an agent to start a team chat.
    </div>
  )
}
