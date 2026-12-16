"use client"

import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ActivityIcon,
  BookOpenIcon,
  BrainIcon,
  HistoryIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  ReceiptTextIcon,
  SettingsIcon,
  SquarePenIcon,
  Trash2Icon,
  TicketIcon,
  ZapIcon,
} from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { ChatView } from "@/components/agents/chat-view"
import { ConversationSkeleton } from "@/components/agents/conversation-skeleton"
import { PanelOpenerProvider } from "@/components/agents/panel-opener"
import { CloseSplitButton, SplitButton } from "@/components/agents/split-controls"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { useAnimation } from "@/hooks/use-animation"
import { effectiveModel, useAgent } from "@/components/agents/use-workspace"
import { displayName } from "@/lib/agents"
import type { ConversationSummary } from "@/lib/api/types"
import { usePanel, useSessionStore, type PanelKind } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

/** Which conversation is open: a saved one, or a new one (its id picked here; its first message creates it). */
type Open = { id: string; isNew: boolean }

/** Chats listed under History. */
const HISTORY = 20
/** Roomier rows than the default menu's. */
const ITEM = "gap-2.5 px-2.5 py-2"

/**
 * One agent's conversation: header (opens the profile), thread, composer.
 * Opens the user's latest conversation with the agent; "New chat" starts
 * another, and the menu switches between recent ones. `?c=<id>` opens that
 * one instead (coming back from connecting an app in it).
 *
 * Split view: `side` is the chat opened beside the page's (it can be
 * closed, and doesn't follow `?c=`); `splitting` says one is open.
 */
export function AgentChat({
  agentId,
  side = false,
  splitting = false,
}: {
  agentId: string
  side?: boolean
  splitting?: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { agent, workspace } = useAgent(agentId)
  const fade = useAnimation("fade")
  const profile = `/agents/${agent.id}/details`
  const ids = { organisationId: workspace.organisation.id, agentId: agent.id }

  const list = useQuery(trpc.conversations.list.queryOptions(ids))
  const [picked, setPicked] = React.useState<Open | null>(null)
  const [fresh] = React.useState(() => crypto.randomUUID())
  const params = useSearchParams()
  const linked = side ? null : params.get("c")
  // A reply you haven't seen: opened first (and kept open once it's read), so the badge leads to it.
  const unread = linked ? undefined : list.data?.find((c) => c.unread)
  if (!picked && unread) setPicked({ id: unread.id, isNew: false })
  // Until one is picked: the one linked, the latest, or a new one when there's none.
  const first = list.data?.find((c) => c.id === linked) ?? list.data?.[0]
  const open: Open | null =
    picked ?? (list.data ? (first ? { id: first.id, isNew: false } : { id: fresh, isNew: true }) : null)

  const conversation = useQuery({
    ...trpc.conversations.get.queryOptions({ ...ids, conversationId: open?.id ?? "" }),
    enabled: !!open && !open.isNew,
    // The thread is useChat's once open; reloading it would reset a reply in progress.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

  const refreshList = () => queryClient.invalidateQueries(trpc.conversations.list.queryFilter(ids))
  const remove = useMutation(
    trpc.conversations.delete.mutationOptions({
      onSuccess: async () => {
        setPicked({ id: crypto.randomUUID(), isNew: true })
        await refreshList()
      },
    }),
  )

  const newChat = () => setPicked({ id: crypto.randomUUID(), isNew: true })
  const switchTo = (c: ConversationSummary) => {
    // Always the saved messages, not a copy cached earlier in this visit.
    void queryClient.invalidateQueries(trpc.conversations.get.queryFilter({ ...ids, conversationId: c.id }))
    setPicked({ id: c.id, isNew: false })
  }
  // Saved once its first reply is (a chat started here too).
  const saved = !!open && !!list.data?.some((c) => c.id === open.id)
  const history = (list.data ?? []).slice(0, HISTORY)

  const loading = !open || (!open.isNew && conversation.isPending)

  // This chat's agent's memory, beside it.
  const pane = side ? "side" : "main"
  // This agent's own panel: each agent keeps theirs.
  const panel = usePanel(agentId, pane, side || splitting)
  const memoryShown = panel === "memory"
  const playbooksShown = panel === "playbooks"
  const ordersShown = panel === "orders"
  const positionsShown = panel === "positions"
  const strategiesShown = panel === "strategies"
  const betsShown = panel === "bets"
  const setPanel = useSessionStore((s) => s.setPanel)
  const toggle = (kind: PanelKind) => setPanel(agentId, pane, panel === kind ? null : kind)
  // What "/new", "/orders", "/playbooks" and "/memory" do: open it (not toggle: it was asked for).
  const slashActions = {
    newChat,
    showOrders: () => setPanel(agentId, pane, "orders"),
    showPositions: () => setPanel(agentId, pane, "positions"),
    showStrategies: () => setPanel(agentId, pane, "strategies"),
    showBets: () => setPanel(agentId, pane, "bets"),
    showPlaybooks: () => setPanel(agentId, pane, "playbooks"),
    showMemory: () => setPanel(agentId, pane, "memory"),
  }
  // What a card in the chat opens beside it (an idea card's strategies).
  const openPanel = React.useCallback((kind: PanelKind) => setPanel(agentId, pane, kind), [setPanel, agentId, pane])
  // A playbook's or an order's chat, opened from the panel beside this one.
  const openRequest = useSessionStore((s) => s.openRequest)
  const [handled, setHandled] = React.useState(openRequest?.n ?? 0)
  if (openRequest && openRequest.pane === pane && openRequest.n !== handled) {
    setHandled(openRequest.n)
    setPicked({ id: openRequest.conversationId, isNew: false })
  }
  React.useEffect(() => {
    if (!openRequest || openRequest.pane !== pane) return
    // Its saved messages (reports came in since), and it in the history list.
    void queryClient.invalidateQueries(
      trpc.conversations.get.queryFilter({ ...ids, conversationId: openRequest.conversationId }),
    )
    void queryClient.invalidateQueries(trpc.conversations.list.queryFilter(ids))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [openRequest?.n])

  return (
    <div className="flex h-full min-h-0 flex-col" {...fade}>
      <ConversationHeader
        href={profile}
        avatar={<AgentAvatar name={agent.name} avatar={agent.avatar} className="size-10" />}
        title={displayName(agent.name)}
        subtitle={agent.role}
        menu={
          <div className="flex items-center gap-1">
            {!side && !splitting && <SplitButton current={agent.id} />}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${agent.name} options`} />}>
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60 p-1.5">
                <DropdownMenuGroup>
                  <DropdownMenuItem className={ITEM} onClick={newChat}>
                    <SquarePenIcon />
                    New chat
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} onClick={() => toggle("memory")}>
                    <BrainIcon />
                    {memoryShown ? "Hide memory" : "Show memory"}
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} onClick={() => toggle("playbooks")}>
                    <BookOpenIcon />
                    {playbooksShown ? "Hide playbooks" : "Show playbooks"}
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} onClick={() => toggle("orders")}>
                    <ReceiptTextIcon />
                    {ordersShown ? "Hide current orders" : "Show current orders"}
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} onClick={() => toggle("positions")}>
                    <ActivityIcon />
                    {positionsShown ? "Hide positions" : "Show positions"}
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} onClick={() => toggle("strategies")}>
                    <ZapIcon />
                    {strategiesShown ? "Hide strategies" : "Show strategies"}
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} onClick={() => toggle("bets")}>
                    <TicketIcon />
                    {betsShown ? "Hide bets" : "Show bets"}
                  </DropdownMenuItem>
                  <DropdownMenuItem className={ITEM} render={<Link href={profile} />}>
                    <SettingsIcon />
                    Agent settings
                  </DropdownMenuItem>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className={ITEM}>
                      <HistoryIcon />
                      History
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto p-1.5">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="px-2.5 py-1.5">Previous chats</DropdownMenuLabel>
                        {history.length === 0 && (
                          <p className="px-2.5 py-2 t-meta text-g-3">
                            {list.isPending ? "Loading…" : "No chats yet."}
                          </p>
                        )}
                        {history.map((c) => (
                          <DropdownMenuItem
                            key={c.id}
                            onClick={() => switchTo(c)}
                            data-current={c.id === open?.id || undefined}
                            className={`${ITEM} data-current:bg-accent`}
                          >
                            <MessageSquareIcon />
                            <span className="min-w-0 flex-1 truncate">{c.title ?? "Untitled chat"}</span>
                            {c.unread && c.id !== open?.id && (
                              <span aria-label="Unread" className="size-1.5 shrink-0 rounded-full bg-primary" />
                            )}
                            <span className="shrink-0 t-meta text-g-4">{when(c.lastMessageAt)}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </DropdownMenuGroup>
                {saved && open && (
                  <>
                    <DropdownMenuSeparator className="my-1.5" />
                    <DropdownMenuItem
                      variant="destructive"
                      className={ITEM}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate({ ...ids, conversationId: open.id })}
                    >
                      <Trash2Icon />
                      Delete this chat
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {side && <CloseSplitButton />}
          </div>
        }
      />
      {loading ? (
        <ConversationSkeleton bare />
      ) : (
        <PanelOpenerProvider value={openPanel}>
          <ChatView
            // A fresh useChat per conversation.
            key={open.id}
            organisationId={workspace.organisation.id}
            agentId={agent.id}
            conversationId={open.id}
            initialMessages={open.isNew ? [] : (conversation.data?.messages ?? [])}
            initialRunning={!open.isNew && !!conversation.data?.running}
            agentName={agent.name}
            agentAvatar={agent.avatar}
            agentRole={agent.role}
            model={effectiveModel(agent, workspace)}
            slashActions={slashActions}
            // A new chat stays open as itself once it exists (not reloaded as "the latest").
            onStarted={() => {
              setPicked((current) => current ?? open)
              void refreshList()
            }}
            onReplyFinished={() => {
              void refreshList()
              // Something may have been saved to memory meanwhile.
              if (memoryShown) void queryClient.invalidateQueries(trpc.workspace.get.queryFilter())
            }}
          />
        </PanelOpenerProvider>
      )}
    </div>
  )
}

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" })
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })

/** When a chat was last active: the time today, else the day. */
function when(iso: string): string {
  const date = new Date(iso)
  return date.toDateString() === new Date().toDateString() ? timeFormat.format(date) : dayFormat.format(date)
}

export function ConversationHeader({
  avatar,
  title,
  subtitle,
  menu,
  href,
  linkLabel = "Open profile",
}: {
  avatar: React.ReactNode
  title: React.ReactNode
  subtitle: React.ReactNode
  menu?: React.ReactNode
  /** Makes the avatar and name a link (e.g. to the agent's profile). */
  href?: string
  /** What the link does, for screen readers. */
  linkLabel?: string
}) {
  const avatarHop = useAnimation(["avatar-hop", "highlight"])
  const identity = (
    <>
      <span className="flex">{avatar}</span>
      <div className="flex min-w-0 flex-col text-left">
        <h1 className="truncate t-title text-g-1">{title}</h1>
        <p className="truncate t-body text-g-3">{subtitle}</p>
      </div>
    </>
  )
  return (
    <header className="flex h-[76px] shrink-0 items-center gap-3 border-b border-border bg-background px-4 md:px-6">
      <SidebarTrigger className="md:hidden" />
      {href ? (
        <Link
          href={href}
          className="-mx-2 flex min-w-0 items-center gap-3 rounded-[var(--g-r-lg)] px-2 py-1 hover:bg-accent"
          aria-label={linkLabel}
          {...avatarHop}
        >
          {identity}
        </Link>
      ) : (
        <span className="flex min-w-0 items-center gap-3" {...avatarHop}>
          {identity}
        </span>
      )}
      <div className="ml-auto">{menu}</div>
    </header>
  )
}
