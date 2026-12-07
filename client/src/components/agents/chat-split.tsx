"use client"

import * as React from "react"

import { AgentChat } from "@/components/agents/agent-chat"
import { TEAM, useSplitSide } from "@/components/agents/use-split"
import { TeamChat } from "@/components/team/team-chat"
import { cn } from "@/lib/utils"
import { useSessionStore, type SplitPane } from "@/stores/session-store"

/**
 * The page's chat (`main`: an agent's id, or TEAM), and beside it another
 * when split view is on (wide screens only). The chat last clicked or typed
 * in is focused (a line across its top): a chat opened from the sidebar
 * replaces it. The page's chat keeps its place either way, so opening or
 * closing the other doesn't reload it.
 */
export function ChatSplit({ main }: { main: string }) {
  const side = useSplitSide(main)
  const focus = useSessionStore((s) => s.splitFocus)

  return (
    <div className="flex h-full min-h-0">
      <Pane pane="main" focused={!!side && focus === "main"}>
        <Chat key={main} chat={main} splitting={!!side} />
      </Pane>
      {side && (
        <Pane pane="side" focused={focus === "side"} className="hidden border-l border-border md:flex">
          <Chat key={side} chat={side} side />
        </Pane>
      )}
    </div>
  )
}

function Chat({ chat, side, splitting }: { chat: string; side?: boolean; splitting?: boolean }) {
  return chat === TEAM ? (
    <TeamChat side={side} splitting={splitting} />
  ) : (
    <AgentChat agentId={chat} side={side} splitting={splitting} />
  )
}

function Pane({
  pane,
  focused,
  className,
  children,
}: {
  pane: SplitPane
  focused: boolean
  className?: string
  children: React.ReactNode
}) {
  const setFocus = useSessionStore((s) => s.setSplitFocus)
  const focus = () => setFocus(pane)
  return (
    <div
      className={cn("relative flex min-w-0 flex-1 flex-col", className)}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
    >
      {focused && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-primary" />}
      {children}
    </div>
  )
}
