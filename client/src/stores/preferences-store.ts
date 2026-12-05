"use client"

import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

/** How long a remembered return from an app's site stays good. */
const RETURN_MS = 30 * 60_000

/**
 * What the app remembers for this browser, persisted to localStorage:
 * only the user's own place in the app, never server data or live state
 * (that's TanStack Query and the session store). Read it in effects and
 * handlers, not while rendering: the server render has none of it.
 */
interface PreferencesState {
  /** The last conversation open, for Settings → Back. */
  lastConversation: string | null
  setLastConversation: (path: string) => void
  /**
   * The page to come back to while the browser is at an app's site
   * (connecting it), for when the site doesn't hand it back.
   */
  connectReturn: { returnTo: string; at: number } | null
  rememberReturn: (returnTo: string) => void
  /** The remembered page, once (none if it's old). */
  takeReturn: () => string | undefined
}

export const usePreferences = create<PreferencesState>()(
  persist(
    (set, get) => ({
      lastConversation: null,
      setLastConversation: (path) => set({ lastConversation: path }),
      connectReturn: null,
      rememberReturn: (returnTo) => set({ connectReturn: { returnTo, at: Date.now() } }),
      takeReturn: () => {
        const saved = get().connectReturn
        set({ connectReturn: null })
        if (!saved || Date.now() - saved.at > RETURN_MS || !saved.returnTo.startsWith("/")) return undefined
        return saved.returnTo
      },
    }),
    {
      name: "makbots:preferences",
      version: 1,
      // Unavailable (private mode, blocked): it just isn't remembered.
      storage: createJSONStorage(() => localStorage),
      partialize: ({ lastConversation, connectReturn }) => ({ lastConversation, connectReturn }),
    },
  ),
)
