"use client"

import * as React from "react"
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type PointerActivationConstraint,
} from "@dnd-kit/core"
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers"
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  ArrowLeftRightIcon,
  BotIcon,
  Building2Icon,
  ChevronLeftIcon,
  CpuIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  LogOutIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  PinIcon,
  PinOffIcon,
  Trash2Icon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SettingsIcon,
  SunMoonIcon,
  UserRoundIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react"

import { ALTANA_ON } from "@/components/apps/apps-catalog"
import { AgentAvatar, AgentAvatarStack } from "@/components/agents/agent-avatar"
import { rememberChat } from "@/lib/last-chat"
import { membersOf, useTeamChats } from "@/components/team/use-team-chat"
import { CreateGroupButton } from "@/components/team/create-group-button"
import { DeleteGroupDialog } from "@/components/team/delete-group"
import { useTradingSession, WorkingDot } from "@/components/team/use-trading-session"
import { usePins } from "@/components/agents/use-pins"
import { StatusDot } from "@/components/agents/status-pill"
import { useAgentActivity } from "@/components/agents/use-agent-activity"
import { useWarmAgent } from "@/components/agents/use-warm-agent"
import { usePreferences } from "@/stores/preferences-store"
import { useRestoredLayout, useSessionStore } from "@/stores/session-store"
import { SPLIT_MEDIA, chatOfPath, useSplitSide } from "@/components/agents/use-split"
import { teamKey } from "@/lib/team-key"
import { LogoutButton } from "@/components/settings/logout-button"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAnimation } from "@/hooks/use-animation"
import { useWorkspace } from "@/components/agents/use-workspace"
import { displayName, STATUS_LABEL } from "@/lib/agents"
import type { Agent, AgentActivity } from "@/lib/api/types"
import { toolLabel } from "@/lib/tool-labels"
import { cn } from "@/lib/utils"


/**
 * The app's sidebar. Conversations everywhere, except under /settings where
 * it becomes the settings menu (with Back to the last conversation).
 */
export function AppSidebar() {
  // On every page: the split view and panel last left, back before anything changes them.
  useRestoredLayout()
  const pathname = usePathname()
  const { organisation } = useWorkspace()
  const inSettings = pathname.startsWith("/settings")

  // Remember the last conversation, for Settings → Back.
  const setLastConversation = usePreferences((s) => s.setLastConversation)
  React.useEffect(() => {
    if (!inSettings) setLastConversation(pathname)
    // And for the next time the app opens: home goes back to it.
    rememberChat(pathname)
  }, [inSettings, pathname, setLastConversation])

  return (
    <Sidebar variant="floating" collapsible="icon">
      {inSettings ? <SettingsNav pathname={pathname} /> : <ConversationNav pathname={pathname} />}

      <SidebarFooter className="flex-row items-center gap-1 px-3 pb-3">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-[30%] bg-primary t-caption text-primary-foreground">
          {organisation.name.charAt(0).toUpperCase()}
        </span>
        <span data-workspace-name className="truncate t-label text-g-1">
          {organisation.name}
        </span>
        <span className="ml-auto flex items-center in-data-[collapsible=icon]:ml-0 in-data-[collapsible=icon]:flex-col">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Apps"
                  aria-current={pathname.startsWith("/apps") ? "page" : undefined}
                  nativeButton={false}
                  render={<Link href="/apps" />}
                />
              }
            >
              <LayoutGridIcon />
            </TooltipTrigger>
            <TooltipContent>Apps</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Settings"
                  aria-current={inSettings ? "page" : undefined}
                  nativeButton={false}
                  render={<Link href="/settings" />}
                />
              }
            >
              <SettingsIcon />
            </TooltipTrigger>
            <TooltipContent>Settings</TooltipContent>
          </Tooltip>
        </span>
      </SidebarFooter>
    </Sidebar>
  )
}

/** Search, then the chats: pinned ones first (latest pin on top), then the group chats, then each agent. */
function ConversationNav({ pathname }: { pathname: string }) {
  const { agents } = useWorkspace()
  const activity = useAgentActivity()
  const warm = useWarmAgent()
  const [query, setQuery] = React.useState("")
  const fade = useAnimation("fade")
  const q = query.trim().toLowerCase()
  const shown = q ? agents.filter((a) => `${a.name} ${a.role}`.toLowerCase().includes(q)) : agents
  const { chats } = useTeamChats()
  const groups = q ? chats.filter((c) => c.name.toLowerCase().includes(q)) : chats
  const { pins, order, toggle, reorder } = usePins()
  // The kind of row being dragged: the others can't be dropped on.
  const [draggingBlock, setDraggingBlock] = React.useState<"pinned" | "rest" | null>(null)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: DRAG_START }))
  const [deleting, setDeleting] = React.useState<{ id: string; name: string } | null>(null)

  // Split view: a chat opened here replaces the focused one; one already open is focused instead.
  const mainId = chatOfPath(pathname)
  const side = useSplitSide(mainId)
  const focus = useSessionStore((s) => s.splitFocus)
  const setSplit = useSessionStore((s) => s.setSplit)
  const setSplitFocus = useSessionStore((s) => s.setSplitFocus)
  const openChat = (id: string) => (event: React.MouseEvent) => {
    if (!side || event.metaKey || event.ctrlKey || event.shiftKey || !window.matchMedia(SPLIT_MEDIA).matches) return
    if (id === mainId) setSplitFocus("main")
    else if (id === side) setSplitFocus("side")
    else if (focus === "side") setSplit(id)
    // The page's chat is focused: the link opens the chat there, beside the same one.
    else return
    event.preventDefault()
  }

  // Group chats first, then each agent (until the user drags them into their own order).
  const rows: { id: string; row: (index: number, chrome: RowChrome) => React.ReactNode }[] = []
  const agentRows: typeof rows = shown.map((agent) => {
    const href = `/agents/${agent.id}`
    return {
      id: agent.id,
      row: (index, chrome) => (
        <AgentRow
          key={agent.id}
          agent={agent}
          activity={activity.get(agent.id)}
          href={href}
          index={index}
          active={pathname === href || pathname.startsWith(`${href}/`) || agent.id === side}
          onOpen={openChat(agent.id)}
          onWarm={() => warm(agent.id)}
          chrome={chrome}
        />
      ),
    }
  })
  for (const chat of groups) {
    const href = `/team/${chat.id}`
    const key = teamKey(chat.id)
    rows.push({
      id: chat.id,
      row: (index, chrome) => (
        <TeamRow
          key={chat.id}
          teamChatId={chat.id}
          name={chat.name}
          href={href}
          members={membersOf(chat, agents)}
          index={index}
          activity={activity.get(chat.id)}
          active={pathname === href || pathname.startsWith(`${href}/`) || side === key}
          onOpen={openChat(key)}
          chrome={{ ...chrome, onDelete: () => setDeleting({ id: chat.id, name: chat.name }) }}
        />
      ),
    })
  }
  rows.push(...agentRows)
  // Pinned first, in the pins' order; then the rest as dragged (ones never dragged after, as they come).
  const pinned = pins.flatMap((id) => rows.find((r) => r.id === id) ?? [])
  const place = (id: string) => {
    const i = order.indexOf(id)
    return i < 0 ? order.length : i
  }
  const rest = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !pins.includes(r.id))
    .sort((a, b) => place(a.r.id) - place(b.r.id) || a.i - b.i)
    .map(({ r }) => r)
  const ordered = [...pinned, ...rest]

  // Rows move among their own kind: the pinned among the pinned, the rest among the rest.
  // Not while searching: only some rows are showing.
  const blockOf = (id: string) => (pins.includes(id) ? "pinned" : "rest")
  const idsOf = (block: "pinned" | "rest") => (block === "pinned" ? pinned : rest).map((r) => r.id)
  const onDragStart = ({ active }: DragStartEvent) => setDraggingBlock(blockOf(String(active.id)))
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDraggingBlock(null)
    swallowNextClick()
    if (!over || active.id === over.id) return
    const id = String(active.id)
    const block = blockOf(id)
    if (blockOf(String(over.id)) !== block) return
    const ids = idsOf(block)
    reorder(block, arrayMove(ids, ids.indexOf(id), ids.indexOf(String(over.id))))
  }
  const moveBy = (id: string, step: -1 | 1) => {
    const ids = idsOf(blockOf(id))
    const at = ids.indexOf(id)
    const to = at + step
    if (to < 0 || to >= ids.length) return
    ;[ids[at], ids[to]] = [ids[to], ids[at]]
    reorder(blockOf(id), ids)
  }
  const chromeOf = (id: string): RowChrome => {
    const ids = idsOf(blockOf(id))
    const at = ids.indexOf(id)
    const canDrag = !q
    return {
      pinned: pins.includes(id),
      onTogglePin: () => toggle(id),
      onMoveUp: canDrag && at > 0 ? () => moveBy(id, -1) : undefined,
      onMoveDown: canDrag && at < ids.length - 1 ? () => moveBy(id, 1) : undefined,
      // Not while searching; and while another kind is dragged, these stay put.
      sort: { id, disabled: !canDrag || (draggingBlock !== null && draggingBlock !== blockOf(id)) },
    }
  }

  return (
    <>
      {/* Search and "Create group" wait for room: while the sidebar opens they'd spill out of it. */}
      <SidebarHeader className="@container gap-2 p-3 pb-1" {...fade}>
        <InputGroup data-search className="@max-[11rem]:hidden motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search agents"
            aria-label="Search agents"
          />
        </InputGroup>
        <CreateGroupButton className="my-1.5 h-10 w-full in-data-[collapsible=icon]:hidden @max-[11rem]:hidden motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300" />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup className="px-2">
          <SidebarGroupContent>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis, restrictToParentElement]}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDragCancel={() => setDraggingBlock(null)}
            >
              <SidebarMenu className="gap-1">
                <SortableContext items={pinned.map((r) => r.id)} strategy={verticalListSortingStrategy}>
                  {pinned.map((r, index) => r.row(index, chromeOf(r.id)))}
                </SortableContext>
                <SortableContext items={rest.map((r) => r.id)} strategy={verticalListSortingStrategy}>
                  {rest.map((r, index) => r.row(pinned.length + index, chromeOf(r.id)))}
                </SortableContext>
                {ordered.length === 0 && (
                  <li className="px-3 py-6 text-center t-meta text-g-3">
                    {agents.length === 0 ? "No agents yet." : `Nothing matches “${query}”.`}
                  </li>
                )}
              </SidebarMenu>
            </DndContext>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <DeleteGroupDialog group={deleting} onClose={() => setDeleting(null)} />
    </>
  )
}

/** Settings sections, grouped like the backend's data: AI, organisation, you. */
const SETTINGS_SECTIONS = [
  {
    label: "AI",
    items: [
      { href: "/settings/ai", label: "AI accounts", icon: KeyRoundIcon },
      { href: "/settings/models", label: "Models", icon: CpuIcon },
    ],
  },
  {
    label: "Organisation",
    items: [
      { href: "/settings/organisation", label: "General", icon: Building2Icon },
      { href: "/settings/agents", label: "Agents", icon: BotIcon },
      { href: "/settings/members", label: "Members", icon: UsersIcon },
      { href: "/settings/organisations", label: "Organisations", icon: ArrowLeftRightIcon },
    ],
  },
  {
    label: "You",
    items: [
      { href: "/settings/account", label: "Account", icon: UserRoundIcon },
      // Spending limits are Altana's: only while it's offered.
      ...(ALTANA_ON ? [{ href: "/settings/spending", label: "Spending", icon: WalletIcon } as const] : []),
      { href: "/settings/appearance", label: "Appearance", icon: SunMoonIcon },
    ],
  },
] as const

function SettingsNav({ pathname }: { pathname: string }) {
  const router = useRouter()
  const fade = useAnimation("fade")

  function back() {
    // None remembered: the first agent.
    router.push(usePreferences.getState().lastConversation ?? "/")
  }

  return (
    <>
      <SidebarHeader className="gap-3 px-2 pt-3 pb-1" {...fade}>
        <div className="flex items-center justify-between in-data-[collapsible=icon]:flex-col-reverse in-data-[collapsible=icon]:justify-center in-data-[collapsible=icon]:gap-1">
          <SidebarMenu className="w-auto">
            <SidebarMenuItem>
              <SettingsRow label="Back" icon={ChevronLeftIcon} onClick={back} />
            </SidebarMenuItem>
          </SidebarMenu>
          <CollapseToggle />
        </div>
        <h2 className="px-2.5 t-title text-g-1 in-data-[collapsible=icon]:hidden">App settings</h2>
      </SidebarHeader>

      <SidebarContent {...fade}>
        {SETTINGS_SECTIONS.map((section) => (
          <SidebarGroup key={section.label} className="px-2">
            <SidebarGroupLabel>{section.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {section.items.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SettingsRow label={item.label} icon={item.icon} href={item.href} active={pathname === item.href || pathname.startsWith(`${item.href}/`)} />
                  </SidebarMenuItem>
                ))}
                {section.label === "You" && (
                  <SidebarMenuItem>
                    <LogoutButton trigger={<SidebarMenuButton data-settings-row aria-label="Log out" />}>
                      <LogOutIcon />
                      <span>Log out</span>
                    </LogoutButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </>
  )
}

/** A settings menu row: a link, or an action (Back). Highlights and presses. */
function SettingsRow({
  label,
  icon: Icon,
  href,
  active = false,
  onClick,
}: {
  label: string
  icon: React.ComponentType
  href?: string
  active?: boolean
  onClick?: () => void
}) {
  const motion = useAnimation(["highlight", "press"])
  return (
    <SidebarMenuButton
      data-settings-row
      isActive={active}
      tooltip={label}
      onClick={onClick}
      render={href ? <Link href={href} /> : undefined}
      {...motion}
    >
      <Icon />
      <span>{label}</span>
    </SidebarMenuButton>
  )
}

/** Collapse to an avatar rail and back (also ⌘B / Ctrl+B). */
function CollapseToggle() {
  const { state, toggleSidebar, isMobile } = useSidebar()
  if (isMobile) return null
  const collapsed = state === "collapsed"
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleSidebar}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          />
        }
      >
        {collapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
      </TooltipTrigger>
      <TooltipContent side="right" className="flex items-center gap-2">
        {collapsed ? "Expand" : "Collapse"}
        <KbdGroup>
          <Kbd>⌘</Kbd>
          <Kbd>B</Kbd>
        </KbdGroup>
      </TooltipContent>
    </Tooltip>
  )
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" })

/** "10:22" today, "2 Dec" before. */
function timeOf(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return date.toDateString() === new Date().toDateString() ? clock.format(date) : day.format(date)
}

/** "12s", "4m 10s", "13h 16m". */
function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** The time now, ticking every second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!on) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [on])
  return now
}

/**
 * The agent's status line: "Working · Checking your calendar… · 4m 10s",
 * "● Needs you · Add to your calendar", "Done · the reply's first words",
 * "Ready". Live (useAgentActivity).
 */
function ActivityLine({ activity, role }: { activity: AgentActivity | undefined; role: string }) {
  const working = activity?.status === "working"
  const now = useNow(working)
  if (!activity) return <span className="truncate t-meta text-g-3">{role}</span>
  const { status } = activity
  const detail = working && activity.tool ? toolLabel(activity.tool, true) : activity.detail
  const label = (
    <span
      data-status={status}
      className={cn("shrink-0 font-medium", status === "ready" ? "text-g-2" : "text-(--st-text)", status === "needs-you" && "text-g-1")}
    >
      {STATUS_LABEL[status]}
    </span>
  )
  return (
    <span className="flex min-w-0 items-center gap-1 t-meta text-g-3">
      {status === "needs-you" && (
        <span className="mr-0.5">
          <StatusDot status={status} />
        </span>
      )}
      {label}
      {detail && (
        <>
          <span aria-hidden="true">·</span>
          <span className="min-w-0 truncate">{detail}</span>
        </>
      )}
      {working && activity.since && (
        <>
          <span aria-hidden="true">·</span>
          <span className="shrink-0 tabular-nums">{duration(now - Date.parse(activity.since))}</span>
        </>
      )}
    </span>
  )
}

/** How many members are named before "+N more". */
const NAMED = 3

/**
 * The team chat: its first three members' characters, its name, and what's
 * happening in it as on an agent's row ("Working · Koko: Writing"), or
 * who's in it before anything has.
 */
function TeamRow({
  teamChatId,
  name,
  href,
  members,
  index,
  activity,
  active,
  onOpen,
  chrome,
}: {
  teamChatId: string
  name: string
  href: string
  members: Agent[]
  index: number
  activity?: AgentActivity
  active: boolean
  /** Before the link opens it: may open it in split view instead. */
  onOpen?: (event: React.MouseEvent) => void
  chrome: RowChrome
}) {
  const pinned = chrome.pinned
  const motion = useAnimation(["rise", "highlight", "press"], { index })
  // A trading session running there: the agents are at work even when no one is answering.
  const session = useTradingSession(teamChatId)
  const trading = session.running ? session.session : null
  const more = members.length - NAMED
  const who = members.slice(0, NAMED).map((m) => displayName(m.name)).join(", ") + (more > 0 ? ` +${more} more` : "")
  const time = timeOf(activity?.at ?? null)
  // Nothing has happened yet: who's in it.
  const quiet = !activity || (activity.status === "ready" && !activity.detail)
  return (
    <PinnableItem chrome={chrome}>
      <SidebarMenuButton
        size="lg"
        data-conversation
        isActive={active}
        render={<Link href={href} />}
        onClick={onOpen}
        tooltip={name}
        {...motion}
      >
        <AgentAvatarStack
          agents={members}
          className="size-10"
          working={
            activity?.status === "working" || (trading ? trading.members.map((m) => m.name) : false)
          }
        />
        <span data-row-text className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate t-name text-g-1">{name}</span>
            {pinned && <PinMark />}
            {time && <span className="ml-auto shrink-0 pl-1 t-meta text-g-3 tabular-nums">{time}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1">
              {trading && activity?.status !== "working" ? (
                <span className="flex min-w-0 items-center gap-1 t-meta text-g-3">
                  <WorkingDot className="mr-0.5" />
                  <span className="shrink-0 font-medium text-(--g-st-working-text)">Working</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{trading.mode === "paper" ? "Paper" : "Live"} trading session</span>
                </span>
              ) : quiet ? (
                <span className="block truncate t-meta text-g-3">{who}</span>
              ) : (
                <ActivityLine activity={activity} role={who} />
              )}
            </span>
            {/* The open chat is being read: no badge on it, even before the server says so. */}
            {!!activity?.unread && !active && <UnreadCount count={activity.unread} />}
          </span>
        </span>
      </SidebarMenuButton>
    </PinnableItem>
  )
}

/** Chats with replies not seen yet, by a row. */
function UnreadCount({ count }: { count: number }) {
  return (
    <span
      className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums"
      aria-label={`${count} unread`}
    >
      {count}
    </span>
  )
}

/** Shown by a pinned chat's name. */
function PinMark() {
  return <PinIcon aria-label="Pinned" className="size-3! shrink-0 rotate-45 text-g-4" />
}

/** What a chat row can do besides open: pin, move (dragged, or from its menu), be deleted (a group). */
type RowChrome = {
  pinned: boolean
  onTogglePin: () => void
  /** Missing at the top or bottom of its kind, and while searching. */
  onMoveUp?: () => void
  onMoveDown?: () => void
  /** A group chat's. */
  onDelete?: () => void
  /** Dragged to move it (disabled while searching). */
  sort: {
    id: string
    disabled: boolean
  }
}

/** A drag ends with a click on the row it dropped: that click mustn't open it. */
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener("click", swallow, { capture: true, once: true })
  // No click came (dropped off the row): the next real one goes through.
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 100)
}

/** A drag starts once the pointer has moved a little: a click still opens the chat. */
const DRAG_START: PointerActivationConstraint = { distance: 6 }

/**
 * Drags with a mouse or pen only: on touch, a long press opens the row's menu
 * (Move up / Move down) and a swipe scrolls the list.
 */
class MouseSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent: event }: React.PointerEvent) =>
        event.pointerType !== "touch" && event.isPrimary && event.button === 0,
    },
  ]
}

/**
 * A chat row: dragged to move it (among the pinned, or among the rest), a
 * pin button on hover (desktop), and Pin / Move / Delete on right-click or a
 * long press (touch).
 */
function PinnableItem({ chrome, children }: { chrome: RowChrome; children: React.ReactNode }) {
  const { pinned, onTogglePin, sort } = chrome
  const label = pinned ? "Unpin chat" : "Pin chat"
  const Icon = pinned ? PinOffIcon : PinIcon
  const { setNodeRef, listeners, transform, transition, isDragging: lifted } = useSortable({
    id: sort.id,
    disabled: sort.disabled,
  })
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <SidebarMenuItem
            ref={setNodeRef}
            {...listeners}
            // The link's own drag (its address) would fight the row's.
            onDragStart={(event) => event.preventDefault()}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={cn(
              lifted &&
                "z-20 cursor-grabbing rounded-lg bg-sidebar shadow-lg ring-1 ring-border/60 [&_[data-conversation]]:scale-[1.02] [&_[data-conversation]]:transition-transform",
            )}
          />
        }
      >
        {children}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={label}
                onClick={onTogglePin}
                className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md bg-sidebar-accent text-g-3 opacity-0 transition-opacity outline-none group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 group-data-[collapsible=icon]:hidden hover:text-g-1 focus-visible:ring-2 focus-visible:ring-sidebar-ring [@media(hover:none)]:hidden [&>svg]:size-3.5"
              />
            }
          >
            <Icon />
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={onTogglePin}>
          <Icon />
          {label}
        </ContextMenuItem>
        <ContextMenuItem disabled={!chrome.onMoveUp} onClick={chrome.onMoveUp}>
          <ArrowUpIcon />
          Move up
        </ContextMenuItem>
        <ContextMenuItem disabled={!chrome.onMoveDown} onClick={chrome.onMoveDown}>
          <ArrowDownIcon />
          Move down
        </ContextMenuItem>
        {chrome.onDelete && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onClick={chrome.onDelete}>
              <Trash2Icon />
              Delete group
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * One agent: avatar, name, role. Motion: rises in on load (staggered),
 * highlights on hover, presses on click, and its avatar hops while hovered.
 */
function AgentRow({
  agent,
  activity,
  href,
  index,
  active,
  onOpen,
  onWarm,
  chrome,
}: {
  agent: Agent
  activity?: AgentActivity
  href: string
  index: number
  active: boolean
  /** Before the link opens it: may open it in split view instead. */
  onOpen?: (event: React.MouseEvent) => void
  /** Pointed at or focused: load its chat ahead of the click. */
  onWarm?: () => void
  chrome: RowChrome
}) {
  const pinned = chrome.pinned
  const motion = useAnimation(["rise", "highlight", "press", "avatar-hop"], { index })
  const time = timeOf(activity?.at ?? null)
  return (
    <PinnableItem chrome={chrome}>
      <SidebarMenuButton
        size="lg"
        data-conversation
        isActive={active}
        // The page itself is fetched ahead, so opening it doesn't wait on the server.
        render={<Link href={href} prefetch />}
        onClick={onOpen}
        onPointerEnter={onWarm}
        onFocus={onWarm}
        tooltip={displayName(agent.name)}
        {...motion}
      >
        <AgentAvatar
          name={agent.name}
          avatar={agent.avatar}
          // At work until it's done, waiting on you included.
          working={activity?.status === "working" || activity?.status === "needs-you"}
          className="size-10"
        />
        <span data-row-text className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="shrink-0 t-name text-g-1">{displayName(agent.name)}</span>
            {pinned && <PinMark />}
            {activity && <span className="min-w-0 truncate t-meta text-g-3">{agent.role}</span>}
            {time && <span className="ml-auto shrink-0 pl-1 t-meta text-g-3 tabular-nums">{time}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1">
              <ActivityLine activity={activity} role={agent.role} />
            </span>
            {/* The open chat is being read: no badge on it, even before the server says so. */}
            {!!activity?.unread && !active && <UnreadCount count={activity.unread} />}
          </span>
        </span>
      </SidebarMenuButton>
    </PinnableItem>
  )
}
