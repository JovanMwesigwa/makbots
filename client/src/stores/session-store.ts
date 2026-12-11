"use client"

import { create } from "zustand"

/**
 * Where a conversation's run is, live: from the chat watching it
 * (useConversation, which follows the backend's run over Inngest
 * Realtime), for anything in the app to read. Never persisted: the
 * backend is the truth, and a run may end while the tab is closed.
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
  /** The chat open beside the page's (split view), for this visit: an agent's id, or "team". */
  splitChat: string | null
  /** Opens that chat beside the page's, focused (or closes it, with null). */
  setSplit: (chat: string | null) => void
  /** In split view, the chat last clicked or typed in: a chat opened from the sidebar replaces it. */
  splitFocus: SplitPane
  setSplitFocus: (pane: SplitPane) => void
  /**
   * The chat whose agent's memory is shown, for this visit. Alone, it's a
   * sidebar beside the chat; in split view, that chat takes the window with
   * the memory on its right until it's hidden.
   */
  memoryPane: SplitPane | null
  setMemoryPane: (pane: SplitPane | null) => void
  /** What the panel beside that chat shows: the agent's memory, or its playbooks. */
  panelKind: "memory" | "playbooks"
  setPlaybooksPane: (pane: SplitPane | null) => void
  /** A conversation to open in a chat (from its playbooks panel); `n` tells one ask from the next. */
  openRequest: { pane: SplitPane; conversationId: string; n: number } | null
  openConversation: (pane: SplitPane, conversationId: string) => void
}

/** The page's chat ("main"), or the one beside it ("side"). */
export type SplitPane = "main" | "side"

const same = (a: ConversationRun | undefined, b: ConversationRun) =>
  !!a && (Object.keys(b) as (keyof ConversationRun)[]).every((k) => a[k] === b[k])

export const useSessionStore = create<SessionState>()((set) => ({
  splitChat: null,
  // Opening or closing a chat beside puts the memory away.
  setSplit: (splitChat) => set({ splitChat, splitFocus: splitChat ? "side" : "main", memoryPane: null }),
  splitFocus: "main",
  memoryPane: null,
  setMemoryPane: (memoryPane) => set({ memoryPane, panelKind: "memory" }),
  panelKind: "memory",
  setPlaybooksPane: (memoryPane) => set({ memoryPane, panelKind: "playbooks" }),
  openRequest: null,
  openConversation: (pane, conversationId) =>
    set((state) => ({ openRequest: { pane, conversationId, n: (state.openRequest?.n ?? 0) + 1 } })),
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
}))

/** A conversation's run (idle if no chat is watching it). */
export function useRun(conversationId: string): ConversationRun {
  return useSessionStore((s) => s.runs[conversationId] ?? IDLE_RUN)
}

/** Busy, as the composer sees it: a run going, or a message on its way. */
export function isBusy(run: ConversationRun): boolean {
  return run.running || run.writing || run.acting || run.sending
}
