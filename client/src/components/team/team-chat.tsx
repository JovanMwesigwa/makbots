"use client"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import * as React from "react"
import { ChartCandlestickIcon, ChevronRightIcon, SparklesIcon } from "lucide-react"

import { ConversationHeader } from "@/components/agents/agent-chat"
import { AgentAvatarStack } from "@/components/agents/agent-avatar"
import { ChatView } from "@/components/agents/chat-view"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import type { PromptCommand } from "@/components/kokonutui/ai-prompt"
import { CloseSplitButton, SplitButton } from "@/components/agents/split-controls"
import { Button } from "@/components/ui/button"
import { effectiveModel, useWorkspace } from "@/components/agents/use-workspace"
import { strategyLine, useTradingStrategies } from "@/components/team/trading-strategies"
import { useTeamChat } from "@/components/team/use-team-chat"
import { SessionWorking, useTradingSession, WorkingDot } from "@/components/team/use-trading-session"
import { useAnimation } from "@/hooks/use-animation"
import type { TradingSession, TradingStrategy } from "@/lib/api/types"
import { teamKey } from "@/lib/team-key"
import { cn } from "@/lib/utils"
import { usePanel, useSessionStore } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

/**
 * The group chat with the agents: header (opens its settings), thread,
 * composer. What names no one goes to the lead; "@name" talks to that agent.
 * Split view: `side` is the chat opened beside the page's; `splitting` says
 * one is open.
 */
export function TeamChat({
  teamChatId,
  side = false,
  splitting = false,
}: {
  teamChatId: string
  side?: boolean
  splitting?: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const workspace = useWorkspace()
  const { chat, members, lead, query } = useTeamChat(teamChatId)
  const fade = useAnimation("fade")
  const pane = side ? "side" : "main"
  const key = teamKey(teamChatId)
  const panel = usePanel(key, pane, side || splitting)
  const setPanel = useSessionStore((s) => s.setPanel)
  const { session, running: trading } = useTradingSession(teamChatId, !!chat)
  const strategies = useTradingStrategies()
  const requestStrategy = useSessionStore((s) => s.requestStrategy)
  // "/strategies": pick one, and the session form opens beside the chat, filled in with it.
  const commands = React.useMemo(
    () =>
      strategyCommands(strategies.data ?? [], (strategy) => {
        requestStrategy({ teamChatId, strategyId: strategy.id })
        setPanel(key, pane, "trading")
      }),
    [strategies.data, requestStrategy, setPanel, teamChatId, key, pane],
  )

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
        {query.data?.length ? "This group chat isn't here any more." : "Hire an agent to start a team chat."}
      </div>
    )
  }

  const refresh = () => queryClient.invalidateQueries(trpc.teamChat.list.queryFilter())

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <ConversationHeader
        href={`/team/${chat.id}/settings`}
        linkLabel="Chat settings"
        avatar={
          <AgentAvatarStack
            agents={members}
            className="size-10"
            working={trading && session ? session.members.map((m) => m.name) : false}
          />
        }
        title={chat.name}
        subtitle={
          <>
            {members.length} {members.length === 1 ? "member" : "members"} · {workspace.organisation.name}
            <ChevronRightIcon className="ml-0.5 inline size-3.5 align-[-2px]" />
          </>
        }
        menu={
          <div className="flex items-center gap-1">
            {/* No session: the primary call to start one. Running: which one, and that it's working. */}
            <Button
              variant={trading ? "ghost" : "default"}
              size="sm"
              aria-pressed={panel === "trading"}
              className={cn(trading && panel === "trading" && "bg-foreground/[0.06]")}
              onClick={() => setPanel(key, pane, panel === "trading" ? null : "trading")}
            >
              <ChartCandlestickIcon data-icon="inline-start" />
              {trading ? (session?.mode === "paper" ? "Paper session" : "Live session") : "Start Trade"}
              {trading && <WorkingDot />}
            </Button>
            {!side && !splitting && <SplitButton current={key} />}
            {side && <CloseSplitButton />}
          </div>
        }
      />
      {conversation.isPending ? (
        <ConversationSkeleton bare />
      ) : (
        <ChatView
          // A new lead: a fresh thread, as theirs. Another session (one deleted): the thread as it is now.
          key={`${chat.leadId}:${session?.id ?? ""}`}
          organisationId={workspace.organisation.id}
          agentId={lead.id}
          conversationId={chat.conversationId}
          initialMessages={conversation.data?.messages ?? []}
          initialRunning={!!conversation.data?.running}
          agentName={lead.name}
          agentAvatar={lead.avatar}
          agentRole={lead.role}
          model={effectiveModel(lead, workspace)}
          group={{ name: chat.name, members, href: `/team/${chat.id}` }}
          groupCommands={commands}
          follow={trading}
          footer={trading && session ? <SessionWorking session={session} /> : undefined}
          placeholder={trading && session ? steerHint(session) : undefined}
          onReplyFinished={() => void refresh()}
        />
      )}
    </div>
  )
}

/** A group chat's "/" menu: /strategies, with each strategy (from Playbooks) as its options. */
function strategyCommands(strategies: TradingStrategy[], start: (strategy: TradingStrategy) => void): PromptCommand[] {
  if (!strategies.length) return []
  const taken = new Set<string>()
  // What's typed for each: its name as a word ("momentum-rotation"), told apart if two share it.
  const labelOf = (s: TradingStrategy) => {
    const base = s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "strategy"
    let label = base
    for (let n = 2; taken.has(label); n++) label = `${base}-${n}`
    taken.add(label)
    return label
  }
  const ordered = [...strategies.filter((s) => s.own), ...strategies.filter((s) => !s.own)]
  return [
    {
      id: "strategies",
      label: "strategies",
      description: "Start a trade from a strategy",
      icon: <SparklesIcon />,
      group: "Trading",
      options: ordered.map((s) => ({
        id: s.id,
        label: labelOf(s),
        title: s.name,
        description: `${s.own ? "Yours" : s.style} · ${strategyLine(s)}`,
        icon: s.own ? <SparklesIcon /> : <ChartCandlestickIcon />,
        keywords: [s.style, ...s.rules.markets],
        run: () => start(s),
      })),
    },
  ]
}

/** The composer's hint while a session runs: the user can steer it, e.g. "@boki close ETH". */
function steerHint(session: TradingSession) {
  const who = session.members.find((m) => m.role === "risk") ?? session.members.find((m) => m.role === "trader")
  const market = session.rules.markets[0]?.replace(/^[^:]*:/, "")
  return who && market
    ? `Steer the team: e.g. "be more careful" or "@${who.name} close ${market}"`
    : `Steer the team: e.g. "be more careful"`
}
