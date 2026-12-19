"use client"

import * as React from "react"

import { AgentChat } from "@/components/agents/agent-chat"
import { AgentHistory } from "@/components/agents/agent-history"
import { AgentMemory } from "@/components/agents/agent-memory"
import { AgentOrders } from "@/components/agents/agent-orders"
import { AgentPositions } from "@/components/agents/agent-positions"
import { AgentPlaybooks } from "@/components/agents/agent-playbooks"
import { AgentStrategies } from "@/components/agents/agent-strategies"
import { AgentBets } from "@/components/agents/agent-bets"
import { useChatExists, useSplitSide } from "@/components/agents/use-split"
import { TeamChat } from "@/components/team/team-chat"
import { TradingSessionPanel } from "@/components/team/trading-session-panel"
import { teamIdOf } from "@/lib/team-key"
import { cn } from "@/lib/utils"
import { usePreferences } from "@/stores/preferences-store"
import { useRestoredLayout, useSessionStore, type SplitPane } from "@/stores/session-store"

/** The side panel's width, in pixels: as it comes, and how narrow or wide it can be dragged. */
const PANEL = { initial: 320, min: 280, max: 720 }

/**
 * The page's chat (`main`: an agent's id, or a group chat's key), and beside it another
 * when split view is on (wide screens only). The chat last clicked or typed
 * in is focused (a line across its top): a chat opened from the sidebar
 * replaces it. The page's chat keeps its place either way, so opening or
 * closing the other doesn't reload it.
 *
 * An agent's memory, its playbooks, its orders, its positions, its strategies, or its bets, slides in on the right of its chat
 * (the group chat's trading session beside it). In split view, that
 * chat takes the window while it's shown (the other stays loaded, hidden);
 * on small screens, the memory takes the chat's place.
 */
export function ChatSplit({ main }: { main: string }) {
  useRestoredLayout()
  const side = useSplitSide(main)
  const focus = useSessionStore((s) => s.splitFocus)
  const panels = useSessionStore((s) => s.panels)
  const splitPane = useSessionStore((s) => s.memoryPane)
  const setPanel = useSessionStore((s) => s.setPanel)
  const exists = useChatExists()

  // Alone, the page's agent's own panel; in split view, the one opened there (that chat takes the window).
  const memoryPane: SplitPane | null = side ? splitPane : "main"
  const memoryChat = memoryPane === "side" ? side : memoryPane === "main" ? main : null
  const known = exists(memoryChat) ? memoryChat : null
  // A group chat has one panel: its trading session.
  const panelKind = known && (!teamIdOf(known) || panels[known] === "trading") ? panels[known] : undefined
  const memoryAgent = panelKind ? known : null
  const open = !!memoryAgent
  // In split view, the chat whose memory is shown is the only one on screen.
  const alone = open && side ? memoryPane : null
  // The panel keeps its agent while it slides shut.
  const [shown, setShown] = React.useState(memoryAgent)
  if (memoryAgent && memoryAgent !== shown) setShown(memoryAgent)
  // …and which chat it's beside, for opening a playbook's chat there.
  const [shownPane, setShownPane] = React.useState(memoryPane ?? "main")
  if (memoryAgent && memoryPane && memoryPane !== shownPane) setShownPane(memoryPane)
  // …and what it shows.
  const [shownKind, setShownKind] = React.useState(panelKind)
  if (panelKind && panelKind !== shownKind) setShownKind(panelKind)
  const close = () => shown && setPanel(shown, shownPane, null)
  const shownExists = !!shown && exists(shown)
  const shownTeam = teamIdOf(shown)
  const asideRef = React.useRef<HTMLElement>(null)
  const panel = usePanelWidth(asideRef)

  return (
    <div className="flex h-full min-h-0">
      <Pane
        pane="main"
        focused={!!side && !alone && focus === "main"}
        className={cn(alone === "side" && "hidden", open && "max-md:hidden")}
      >
        <Chat key={main} chat={main} splitting={!!side} />
      </Pane>
      {side && (
        <Pane
          pane="side"
          focused={!alone && focus === "side"}
          className={cn("hidden border-border", alone !== "main" && "md:flex", !alone && "border-l")}
        >
          <Chat key={side} chat={side} side />
        </Pane>
      )}
      <aside
        ref={asideRef}
        aria-hidden={!open}
        inert={!open}
        style={{ "--panel-w": `${PANEL.initial}px` } as React.CSSProperties}
        className={cn(
          "relative shrink-0 overflow-hidden bg-background transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] data-resizing:transition-none motion-reduce:transition-none",
          open ? "w-full border-border md:w-(--panel-w) md:border-l" : "w-0",
        )}
      >
        {open && (
          // Dragged (or arrowed) to make the panel wider or narrower; double-click puts it back.
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the panel"
            aria-valuemin={PANEL.min}
            aria-valuemax={PANEL.max}
            tabIndex={0}
            onPointerDown={panel.start}
            onKeyDown={panel.key}
            onDoubleClick={panel.reset}
            className="group absolute inset-y-0 left-0 z-20 hidden w-2 -translate-x-1/2 cursor-col-resize touch-none outline-none md:block"
          >
            <span
              aria-hidden
              className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary group-active:bg-primary motion-reduce:transition-none"
            />
          </div>
        )}
        <div className="h-full w-full md:w-(--panel-w)">
          {shownExists &&
            (shownKind === "trading" ? (
              shownTeam && <TradingSessionPanel key={shown} teamChatId={shownTeam} onClose={close} />
            ) : shownKind === "history" ? (
              <AgentHistory key={shown} agentId={shown} pane={shownPane} onClose={close} />
            ) : shownKind === "playbooks" ? (
              <AgentPlaybooks key={shown} agentId={shown} pane={shownPane} onClose={close} />
            ) : shownKind === "orders" ? (
              <AgentOrders key={shown} agentId={shown} pane={shownPane} onClose={close} />
            ) : shownKind === "positions" ? (
              <AgentPositions key={shown} agentId={shown} onClose={close} />
            ) : shownKind === "strategies" ? (
              <AgentStrategies key={shown} agentId={shown} onClose={close} />
            ) : shownKind === "bets" ? (
              <AgentBets key={shown} agentId={shown} onClose={close} />
            ) : (
              <AgentMemory key={shown} agentId={shown} onClose={close} />
            ))}
        </div>
      </aside>
    </div>
  )
}

function Chat({ chat, side, splitting }: { chat: string; side?: boolean; splitting?: boolean }) {
  const team = teamIdOf(chat)
  return team ? (
    <TeamChat teamChatId={team} side={side} splitting={splitting} />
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

const clampWidth = (width: number) =>
  Math.round(Math.min(Math.max(width, PANEL.min), Math.min(PANEL.max, window.innerWidth * 0.6)))

/**
 * The side panel's width: the one the user left it at (remembered in this
 * browser), changed by dragging its edge or with the arrow keys. Set on the
 * element as it moves, not through React, and saved when it stops.
 */
function usePanelWidth(ref: React.RefObject<HTMLElement | null>) {
  const setPanelWidth = usePreferences((s) => s.setPanelWidth)
  const apply = React.useCallback(
    (width: number) => {
      const el = ref.current
      if (!el) return
      el.style.setProperty("--panel-w", `${width}px`)
      el.querySelector("[role=separator]")?.setAttribute("aria-valuenow", String(width))
    },
    [ref],
  )
  // The remembered width, once on the page (the server render has none).
  React.useEffect(() => {
    const saved = usePreferences.getState().panelWidth
    if (saved) apply(clampWidth(saved))
  }, [apply])

  const start = (event: React.PointerEvent<HTMLElement>) => {
    const el = ref.current
    if (!el || event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const startX = event.clientX
    const startWidth = el.getBoundingClientRect().width
    let width = startWidth
    el.dataset.resizing = ""
    const move = (e: PointerEvent) => {
      width = clampWidth(startWidth + startX - e.clientX)
      apply(width)
    }
    const stop = () => {
      delete el.dataset.resizing
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", stop)
      handle.removeEventListener("pointercancel", stop)
      setPanelWidth(width)
    }
    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", stop)
    handle.addEventListener("pointercancel", stop)
  }

  const key = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const now = ref.current?.getBoundingClientRect().width ?? PANEL.initial
    const width = clampWidth(now + (event.key === "ArrowLeft" ? 24 : -24))
    apply(width)
    setPanelWidth(width)
  }

  const reset = () => {
    apply(PANEL.initial)
    setPanelWidth(null)
  }

  return { start, key, reset }
}
