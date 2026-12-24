"use client"

import * as React from "react"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

/**
 * Where a conversation's run is, live: from the chat watching it
 * (useConversation, which follows the backend's run over Inngest
 * Realtime), for anything in the app to read. Never persisted: the
 * backend is the truth, and a run may end while the tab is closed.
 * The layout (split view, the panel beside a chat) is: see its persist options.
 *
 * Server data (agents, conversations, activity) stays in TanStack Query.
 */
export interface ConversationRun {
  /** A run is going, from the message that started it to its last step. */
  running: boolean
  /** A reply is being written. */
  writing: boolean
  /** Its last reply asked the user something they haven't answered. */
  waiting: boolean
  /** Doing what the user approved (a payment going through): nothing to stop. */
  acting: boolean
  /** A message is on its way. */
  sending: boolean
}

export const IDLE_RUN: ConversationRun = {
  running: false,
  writing: false,
  waiting: false,
  acting: false,
  sending: false,
}

interface SessionState {
  /** By conversation id: the ones a chat is watching now. */
  runs: Record<string, ConversationRun>
  setRun: (conversationId: string, run: ConversationRun) => void
  /** The chat closed: nobody's watching it any more. */
  dropRun: (conversationId: string) => void
  /** The chat open beside the page's (split view): an agent's id, or "team". */
  splitChat: string | null
  /** Opens that chat beside the page's, focused (or closes it, with null). */
  setSplit: (chat: string | null) => void
  /** In split view, the chat last clicked or typed in: a chat opened from the sidebar replaces it. */
  splitFocus: SplitPane
  setSplitFocus: (pane: SplitPane) => void
  /**
   * The panel each agent's chat has open beside it, by agent id: its
   * memory, its playbooks, or its orders. Each agent keeps its own, so
   * opening another agent's chat shows that one's panel (or none).
   */
  panels: Record<string, PanelKind>
  /**
   * In split view, the chat whose panel is shown: it takes the window,
   * with the panel on its right, until the panel is closed. Opening or
   * closing split view puts it away (the agents keep their panels for
   * when they're alone again).
   */
  memoryPane: SplitPane | null
  /** Opens that panel beside an agent's chat (in that pane), or closes it with null. */
  setPanel: (agentId: string, pane: SplitPane, kind: PanelKind | null) => void
  /** A conversation to open in a chat (from its history, playbooks or orders panel); `n` tells one ask from the next. */
  openRequest: { pane: SplitPane; conversationId: string; isNew?: boolean; n: number } | null
  /** Opens a saved conversation in that pane's chat, or a new one (`isNew`: its id, picked by the caller). */
  openConversation: (pane: SplitPane, conversationId: string, isNew?: boolean) => void
  /** The conversation each pane's chat has open now (not kept): what the history panel marks. */
  openChats: Partial<Record<SplitPane, string>>
  setOpenChat: (pane: SplitPane, conversationId: string | null) => void
  /** How each group chat was left, by its id: on the live view, and with its chat column hidden. */
  liveViews: Record<string, { live?: boolean; chatHidden?: boolean }>
  setLiveView: (teamChatId: string, view: { live?: boolean; chatHidden?: boolean }) => void
  /** A trading strategy to fill a group chat's session form with (from Playbooks); `n` tells one ask from the next. Not kept. */
  strategyRequest: { teamChatId: string; strategyId: string; n: number } | null
  /** Asks that group chat's session form to start from that strategy (null: done with it). */
  requestStrategy: (request: { teamChatId: string; strategyId: string } | null) => void
}

/** The page's chat ("main"), or the one beside it ("side"). */
export type SplitPane = "main" | "side"

/** What the panel beside a chat shows: "trading" is the group chat's (kept under TEAM), the rest an agent's. */
export type PanelKind = "memory" | "history" | "playbooks" | "orders" | "positions" | "strategies" | "bets" | "trading"

/**
 * localStorage, written only once the saved layout has been read: a chat
 * can change the store (its run) before it is, which would save the
 * defaults over it. Unavailable (private mode, blocked): not remembered.
 */
const layoutStorage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => {
    // Checked on the store itself, not a flag: a reloaded module (hot reload) starts unread again.
    if (useSessionStore.persist.hasHydrated()) localStorage.setItem(key, value)
  },
  removeItem: (key: string) => localStorage.removeItem(key),
}

const same = (a: ConversationRun | undefined, b: ConversationRun) =>
  !!a && (Object.keys(b) as (keyof ConversationRun)[]).every((k) => a[k] === b[k])

/** How many strategies were asked for on this page: each request's number. */
let strategyRequests = 0

export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      splitChat: null,
      // Opening or closing a chat beside puts the memory away.
      setSplit: (splitChat) => set({ splitChat, splitFocus: splitChat ? "side" : "main", memoryPane: null }),
      splitFocus: "main",
      memoryPane: null,
      panels: {},
      setPanel: (agentId, pane, kind) =>
        set((state) => {
          const panels = { ...state.panels }
          if (kind) panels[agentId] = kind
          else delete panels[agentId]
          return { panels, memoryPane: kind ? pane : state.memoryPane === pane ? null : state.memoryPane }
        }),
      openRequest: null,
      openConversation: (pane, conversationId, isNew) =>
        set((state) => ({ openRequest: { pane, conversationId, isNew, n: (state.openRequest?.n ?? 0) + 1 } })),
      liveViews: {},
      setLiveView: (teamChatId, view) =>
        set((state) => ({ liveViews: { ...state.liveViews, [teamChatId]: { ...state.liveViews[teamChatId], ...view } } })),
      strategyRequest: null,
      // Each request numbered for good (not from the last one: that's cleared once taken, and a
      // number used again would look already taken, so a second pick would be ignored).
      requestStrategy: (request) => set({ strategyRequest: request && { ...request, n: ++strategyRequests } }),
      openChats: {},
      setOpenChat: (pane, conversationId) =>
        set((state) => {
          if ((state.openChats[pane] ?? null) === conversationId) return state
          const openChats = { ...state.openChats }
          if (conversationId) openChats[pane] = conversationId
          else delete openChats[pane]
          return { openChats }
        }),
      setSplitFocus: (splitFocus) => set((state) => (state.splitFocus === splitFocus ? state : { splitFocus })),
      runs: {},
      setRun: (conversationId, run) =>
        set((state) => (same(state.runs[conversationId], run) ? state : { runs: { ...state.runs, [conversationId]: run } })),
      dropRun: (conversationId) =>
        set((state) => {
          if (!(conversationId in state.runs)) return state
          const runs = { ...state.runs }
          delete runs[conversationId]
          return { runs }
        }),
    }),
    {
      // The layout, kept in this browser so a reload or reopening the app
      // shows the same chats and panel. An agent no longer there is ignored
      // where it's read (useSplitSide, ChatSplit).
      name: "makbots:layout",
      version: 2,
      storage: createJSONStorage(() => layoutStorage),
      partialize: ({ splitChat, splitFocus, memoryPane, panels, liveViews }) => ({
        splitChat,
        splitFocus,
        memoryPane,
        panels,
        liveViews,
      }),
      // Version 1 had one panel for every agent: start each agent with none.
      migrate: (saved, version) => {
        const old = (saved ?? {}) as Partial<SessionState>
        return version < 2 ? { splitChat: old.splitChat ?? null, splitFocus: old.splitFocus ?? "main" } : old
      },
      // Read once on the page (useRestoredLayout), not while the server renders.
      skipHydration: true,
    },
  ),
)

/** Puts back the layout last left in this browser, once per visit (after the first render, so it matches the server's). */
export function useRestoredLayout() {
  React.useEffect(() => {
    if (useSessionStore.persist.hasHydrated()) return
    void useSessionStore.persist.rehydrate()
  }, [])
}

/**
 * The panel open beside an agent's chat in that pane: its own, when it's
 * alone; in split view, only while it's the chat whose panel is shown.
 */
export function usePanel(agentId: string | null, pane: SplitPane, splitView: boolean): PanelKind | null {
  return useSessionStore((s) => {
    if (!agentId) return null
    if (splitView && s.memoryPane !== pane) return null
    return s.panels[agentId] ?? null
  })
}

/** A conversation's run (idle if no chat is watching it). */
export function useRun(conversationId: string): ConversationRun {
  return useSessionStore((s) => s.runs[conversationId] ?? IDLE_RUN)
}

/** Busy, as the composer sees it: a run going, or a message on its way. */
export function isBusy(run: ConversationRun): boolean {
  return run.running || run.writing || run.acting || run.sending
}
