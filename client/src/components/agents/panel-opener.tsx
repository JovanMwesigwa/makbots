"use client"

import * as React from "react"

import type { PanelKind } from "@/stores/session-store"

/**
 * Opens a panel beside the agent chat a card is in (its strategies, its
 * orders…). None outside an agent's chat (the team chat): cards then link
 * to the app's page instead.
 */
const PanelOpener = React.createContext<((kind: PanelKind) => void) | null>(null)

export const PanelOpenerProvider = PanelOpener.Provider

export function usePanelOpener() {
  return React.useContext(PanelOpener)
}
