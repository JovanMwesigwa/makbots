"use client"

import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

/** The most card choices kept: the oldest are forgotten first. */
const KEEP = 500

/**
 * What the user chose on chat cards that only this browser needs to
 * remember: the ideas they dismissed, by card (message, tool call, idea).
 * Kept across pages, reloads and restarts of the app, so a dismissed idea
 * stays dismissed when they come back to the chat. Cards render only once
 * the thread has loaded in the browser, so reading it while rendering them
 * is safe (the server render never shows a card).
 */
interface CardState {
  /** By card key: when it was dismissed (ms), for forgetting the oldest. */
  dismissed: Record<string, number>
  setDismissed: (key: string, dismissed: boolean) => void
}

export const useCardStore = create<CardState>()(
  persist(
    (set) => ({
      dismissed: {},
      setDismissed: (key, dismissed) =>
        set((state) => {
          const next = { ...state.dismissed }
          if (dismissed) next[key] = Date.now()
          else delete next[key]
          const keys = Object.keys(next)
          if (keys.length > KEEP)
            for (const old of keys.sort((a, b) => next[a] - next[b]).slice(0, keys.length - KEEP)) delete next[old]
          return { dismissed: next }
        }),
    }),
    {
      name: "makbots:cards",
      version: 1,
      // Unavailable (private mode, blocked): it just isn't remembered.
      storage: createJSONStorage(() => localStorage),
    },
  ),
)

/** A card's key: the reply, the tool call that answered, and the item on it. */
export const cardKey = (messageId: string, toolCallId: string, itemId: string) =>
  `${messageId}:${toolCallId}:${itemId}`
