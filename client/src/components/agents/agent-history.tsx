"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { HistoryIcon, MessageSquareIcon, SearchIcon, SquarePenIcon, XIcon } from "lucide-react"

import { useAgent } from "@/components/agents/use-workspace"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { ConversationSummary } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useSessionStore, type SplitPane } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

const ICON =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10"

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" })
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
const DAY = 24 * 60 * 60 * 1000

/** When a chat was last active: the time today, else the day. */
function when(iso: string): string {
  const date = new Date(iso)
  return date.toDateString() === new Date().toDateString() ? timeFormat.format(date) : dayFormat.format(date)
}

/** Which group a chat falls in, by when it was last active. */
function groupOf(iso: string, now: Date): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const at = new Date(iso).getTime()
  if (at >= start) return "Today"
  if (at >= start - DAY) return "Yesterday"
  if (at >= start - 6 * DAY) return "This week"
  if (at >= start - 29 * DAY) return "This month"
  return "Older"
}

/** Wide enough that the panel sits beside the chat (on small screens it takes the chat's place). */
const besideChat = () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches

/**
 * An agent's previous chats beside its chat, newest first and grouped by
 * when they were last active: open one, find one by its title, or start a
 * new chat. The one open is marked, and a reply you haven't seen has a dot.
 */
export function AgentHistory({ agentId, pane, onClose }: { agentId: string; pane: SplitPane; onClose?: () => void }) {
  const trpc = useTRPC()
  const { agent, workspace } = useAgent(agentId)
  const name = displayName(agent.name)
  const ids = { organisationId: workspace.organisation.id, agentId }
  const list = useQuery(trpc.conversations.list.queryOptions(ids))
  const current = useSessionStore((s) => s.openChats[pane])
  const openConversation = useSessionStore((s) => s.openConversation)
  const [query, setQuery] = React.useState("")

  const open = (conversationId: string, isNew = false) => {
    openConversation(pane, conversationId, isNew)
    // On a small screen the panel covers the chat: show the chat.
    if (!besideChat()) onClose?.()
  }

  const words = query.trim().toLowerCase()
  const chats = (list.data ?? []).filter((c) => !words || (c.title ?? "Untitled chat").toLowerCase().includes(words))
  const now = new Date()
  const groups: { label: string; chats: ConversationSummary[] }[] = []
  for (const c of chats) {
    const label = groupOf(c.lastMessageAt, now)
    const last = groups.at(-1)
    if (last?.label === label) last.chats.push(c)
    else groups.push({ label, chats: [c] })
  }

  return (
    <section aria-label="History" className="flex h-full min-h-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <HistoryIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="truncate t-body-strong text-g-1">History</h2>
        <span className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => open(crypto.randomUUID(), true)}>
            <SquarePenIcon data-icon="inline-start" />
            New chat
          </Button>
          {onClose && (
            <button type="button" aria-label="Hide history" className={ICON} onClick={onClose}>
              <XIcon className="size-4" />
            </button>
          )}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        {(list.data?.length ?? 0) > 5 && (
          <label className="relative block">
            <span className="sr-only">Find a chat</span>
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-g-4"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a chat"
              className="pl-8"
            />
          </label>
        )}
        {list.isPending ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full rounded-(--g-r-lg)" />
            ))}
          </div>
        ) : list.error ? (
          <p className="t-side text-(--g-danger)">{errorInfo(list.error).message}</p>
        ) : !list.data.length ? (
          <p className="t-side text-g-3">No chats with {name} yet. What you start here shows up in this list.</p>
        ) : !chats.length ? (
          <p className="t-side text-g-3">No chat&apos;s title has &ldquo;{query.trim()}&rdquo; in it.</p>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="flex flex-col gap-0.5">
              <h3 className="px-2.5 pb-1 t-caption text-g-4">{group.label}</h3>
              <ul className="flex flex-col gap-0.5">
                {group.chats.map((c) => {
                  const isOpen = c.id === current
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => open(c.id)}
                        aria-current={isOpen || undefined}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-(--g-r-lg) px-2.5 py-2 text-left outline-hidden transition-colors duration-100 hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/50",
                          isOpen && "bg-accent hover:bg-accent",
                        )}
                      >
                        <MessageSquareIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
                        <span className={cn("min-w-0 flex-1 truncate t-side", c.unread && !isOpen ? "font-medium text-g-1" : "text-g-2")}>
                          {c.title ?? "Untitled chat"}
                        </span>
                        {c.unread && !isOpen && (
                          <span aria-label="Unread" className="size-1.5 shrink-0 rounded-full bg-primary" />
                        )}
                        <span className="shrink-0 t-meta text-g-4 tabular-nums">{when(c.lastMessageAt)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </section>
  )
}
