"use client"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import * as React from "react"
import { ChartCandlestickIcon, ChevronRightIcon, MessagesSquareIcon, OrbitIcon, SparklesIcon } from "lucide-react"

import { ConversationHeader } from "@/components/agents/agent-chat"
import { AgentAvatarStack } from "@/components/agents/agent-avatar"
import { ChatView } from "@/components/agents/chat-view"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import type { PromptCommand } from "@/components/kokonutui/ai-prompt"
import { CloseSplitButton, SplitButton } from "@/components/agents/split-controls"
import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { ButtonGroup } from "@/components/ui/button-group"
import { effectiveModel, useWorkspace } from "@/components/agents/use-workspace"
import { SessionConstellation } from "@/components/team/session-constellation"
import { StrategyStarters } from "@/components/team/strategy-starters"
import { TeamIntroVideo } from "@/components/team/team-intro-video"
import { LiveControls } from "@/components/team/trading-session-panel"
import { strategyLine, useTradingStrategies } from "@/components/team/trading-strategies"
import { START_TRADE } from "@/components/team/team-index"
import { useTeamChat } from "@/components/team/use-team-chat"
import { SessionWorking, useTradingSession, WorkingDot } from "@/components/team/use-trading-session"
import { useAnimation } from "@/hooks/use-animation"
import type { TradingSession, TradingStrategy } from "@/lib/api/types"
import { teamKey } from "@/lib/team-key"
import { cn } from "@/lib/utils"
import { usePanel, useRestoredLayout, useSessionStore } from "@/stores/session-store"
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
  // Kept in this browser: the group opens again on the view it was left on.
  useRestoredLayout()
  const saved = useSessionStore((s) => s.liveViews[teamChatId])
  const setLiveView = useSessionStore((s) => s.setLiveView)
  // Only while the session is running: once it ends (or before one starts), the chat.
  const live = !!saved?.live && trading
  const chatOpen = !saved?.chatHidden
  // Who's writing in the chat now: the live view lights them up.
  const [writing, setWriting] = React.useState<{ name: string; messageId: string } | null>(null)
  const { setOpen: setSidebarOpen, isMobile } = useSidebar()
  // Opening the live view gives it the room: the app sidebar folds away, the chat shows beside it.
  const setView = (view: "chat" | "live") => {
    if (view === "live" && !live) {
      setLiveView(teamChatId, { live: true, chatHidden: false })
      if (!isMobile) setSidebarOpen(false)
      // The session panel too: the live view shows the session, and both at once crowd it.
      if (panel === "trading") setPanel(key, pane, null)
    } else setLiveView(teamChatId, { live: view === "live" })
  }
  // Just set up (?trade=new): the new-trade form opens beside the chat, once
  // the layout kept in this browser is back (it would replace it).
  React.useEffect(() => {
    if (side || !window.location.search.includes(START_TRADE)) return
    const open = () => {
      setLiveView(teamChatId, { live: false })
      setPanel(key, "main", "trading")
      window.history.replaceState(null, "", window.location.pathname)
    }
    if (useSessionStore.persist.hasHydrated()) open()
    else return useSessionStore.persist.onFinishHydration(open)
  }, [side, teamChatId, key, setLiveView, setPanel])
  const avatars = React.useMemo(() => Object.fromEntries(members.map((m) => [m.name, m.avatar ?? null])), [members])
  const strategies = useTradingStrategies()
  // Never run a session in this group: new to it, so its walkthrough shows (an emptied chat alone isn't new).
  const history = useQuery({
    ...trpc.tradingSessions.history.queryOptions({ organisationId: workspace.organisation.id, teamChatId }),
    enabled: !!chat,
  })
  const newcomer = !session && history.data?.length === 0
  const requestStrategy = useSessionStore((s) => s.requestStrategy)
  // A strategy picked ("/strategies", or one of the empty chat's): the session form opens beside the chat, filled in with it.
  const startFrom = React.useCallback(
    (strategy: TradingStrategy) => {
      requestStrategy({ teamChatId, strategyId: strategy.id })
      setLiveView(teamChatId, { live: false })
      setPanel(key, pane, "trading")
    },
    [requestStrategy, setLiveView, setPanel, teamChatId, key, pane],
  )
  const commands = React.useMemo(() => strategyCommands(strategies.data ?? [], startFrom), [strategies.data, startFrom])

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
        sidebarToggle={!side}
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
            {session ? (
              // With a session: the chat, its panel, or the live view. The one showing is in the primary colour.
              <ButtonGroup aria-label="Session and view">
                <Button variant={live ? "outline" : "default"} size="sm" aria-pressed={!live} onClick={() => setView("chat")}>
                  <MessagesSquareIcon data-icon="inline-start" />
                  Chat View
                </Button>
                <Button
                  variant={panel === "trading" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={panel === "trading"}
                  onClick={() => {
                    // One or the other: opening the panel goes back to the chat.
                    if (panel !== "trading" && live) setView("chat")
                    setPanel(key, pane, panel === "trading" ? null : "trading")
                  }}
                >
                  <ChartCandlestickIcon data-icon="inline-start" />
                  Session
                  {trading && <WorkingDot className={cn(panel === "trading" && "[&>span]:bg-primary-foreground")} />}
                </Button>
                <Button
                  variant={live ? "default" : "outline"}
                  size="sm"
                  aria-pressed={live}
                  disabled={!trading}
                  title={trading ? undefined : "Live while a session is running"}
                  onClick={() => setView("live")}
                >
                  <OrbitIcon data-icon="inline-start" />
                  Live View
                </Button>
              </ButtonGroup>
            ) : (
              <>
                {/* No session: the primary call to start one, and split view. */}
                <Button size="sm" aria-pressed={panel === "trading"} onClick={() => setPanel(key, pane, panel === "trading" ? null : "trading")}>
                  <ChartCandlestickIcon data-icon="inline-start" />
                  Start Trade
                </Button>
                {!side && !splitting && <SplitButton current={key} />}
              </>
            )}
            {side && <CloseSplitButton />}
          </div>
        }
      />
      {/* Live: the picture, with the chat beside it like a stream's. The chat stays mounted either way. */}
      <div className={cn("flex min-h-0 flex-1", live && "flex-col lg:flex-row")}>
        {live && session && (
          <SessionConstellation
            session={session}
            groupName={chat.name}
            avatars={avatars}
            chatOpen={chatOpen}
            onToggleChat={() => setLiveView(teamChatId, { chatHidden: chatOpen })}
            writing={writing}
            controls={<LiveControls teamChatId={teamChatId} session={session} />}
          />
        )}
        {conversation.isPending ? (
          <ConversationSkeleton bare />
        ) : (
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              live && "h-[42%] flex-none border-t border-border lg:h-auto lg:w-[380px] lg:border-t-0 lg:border-l",
              live && !chatOpen && "hidden",
            )}
          >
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
              emptyExtra={
                newcomer || (!trading && strategies.data) ? (
                  <>
                    {newcomer && <TeamIntroVideo teamChatId={teamChatId} />}
                    {!trading && strategies.data && <StrategyStarters strategies={strategies.data} onPick={startFrom} />}
                  </>
                ) : undefined
              }
              placeholder={trading && session ? steerHint(session) : undefined}
              onReplyFinished={() => void refresh()}
              onWriting={setWriting}
            />
          </div>
        )}
      </div>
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
