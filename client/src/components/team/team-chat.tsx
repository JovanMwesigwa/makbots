"use client"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronRightIcon } from "lucide-react"

import { ConversationHeader } from "@/components/agents/agent-chat"
import { AgentAvatarStack } from "@/components/agents/agent-avatar"
import { ChatView } from "@/components/agents/chat-view"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { CloseSplitButton, SplitButton } from "@/components/agents/split-controls"
import { TEAM } from "@/components/agents/use-split"
import { effectiveModel, useWorkspace } from "@/components/agents/use-workspace"
import { useTeamChat } from "@/components/team/use-team-chat"
import { useAnimation } from "@/hooks/use-animation"
import { useTRPC } from "@/trpc/client"

/**
 * The group chat with the agents: header (opens its settings), thread,
 * composer. What names no one goes to the lead; "@name" talks to that agent.
 * Split view: `side` is the chat opened beside the page's; `splitting` says
 * one is open.
 */
export function TeamChat({ side = false, splitting = false }: { side?: boolean; splitting?: boolean }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const workspace = useWorkspace()
  const { chat, members, lead, query } = useTeamChat()
  const fade = useAnimation("fade")

  const conversation = useQuery({
    ...trpc.conversations.get.queryOptions({
      organisationId: workspace.organisation.id,
      agentId: chat?.leadId ?? "",
      conversationId: chat?.conversationId ?? "",
    }),
    enabled: !!chat,
    // The thread is useChat's once open; reloading it would reset a reply in progress.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

  if (query.isPending) return <ConversationSkeleton />
  if (!chat || !lead) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center t-side text-g-3">
        Hire an agent to start a team chat.
      </div>
    )
  }

  const refresh = () => queryClient.invalidateQueries(trpc.teamChat.get.queryFilter())

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <ConversationHeader
        href="/team/settings"
        linkLabel="Chat settings"
        avatar={<AgentAvatarStack agents={members} className="size-10" />}
        title={chat.name}
        subtitle={
          <>
            {members.length} {members.length === 1 ? "member" : "members"} · {workspace.organisation.name}
            <ChevronRightIcon className="ml-0.5 inline size-3.5 align-[-2px]" />
          </>
        }
        menu={
          <div className="flex items-center gap-1">
            {!side && !splitting && <SplitButton current={TEAM} />}
            {side && <CloseSplitButton />}
          </div>
        }
      />
      {conversation.isPending ? (
        <ConversationSkeleton bare />
      ) : (
        <ChatView
          // A new lead: a fresh thread, as theirs.
          key={chat.leadId}
          organisationId={workspace.organisation.id}
          agentId={lead.id}
          conversationId={chat.conversationId}
          initialMessages={conversation.data?.messages ?? []}
          initialRunning={!!conversation.data?.running}
          agentName={lead.name}
          agentAvatar={lead.avatar}
          agentRole={lead.role}
          model={effectiveModel(lead, workspace)}
          group={{ name: chat.name, members }}
          onReplyFinished={() => void refresh()}
        />
      )}
    </div>
  )
}
