"use client"

import * as React from "react"
import { useIsFetching, useQueryClient } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import { toast } from "@/components/ui/toast"
import { keepLocal, restoreLocal } from "@/lib/local-cache"

type Phase = "idle" | "syncing" | "offline"

/** How long nothing loads before the sync counts as done. */
const SETTLED_MS = 800

/**
 * The app opens on what this device saved last time (lib/local-cache.ts),
 * and keeps that copy fresh. While the server's data comes in after opening
 * or after the connection comes back, a toast says it's syncing; while
 * offline, that what's shown is the saved copy.
 */
export function LocalSync() {
  const { organisation } = useWorkspace()
  const queryClient = useQueryClient()
  const [phase, setPhase] = React.useState<Phase>("idle")
  const fetching = useIsFetching()

  // Saved copy in, then kept up to date.
  React.useEffect(() => {
    let stopped = false
    let stop: (() => void) | undefined
    void restoreLocal(queryClient, organisation.id).then((filled) => {
      if (stopped) return
      if (!navigator.onLine) setPhase("offline")
      else if (filled > 0) setPhase("syncing")
      stop = keepLocal(queryClient, organisation.id)
    })
    return () => {
      stopped = true
      stop?.()
    }
  }, [queryClient, organisation.id])

  // Offline, and back: what comes in after reconnecting is a sync.
  React.useEffect(() => {
    const offline = () => setPhase("offline")
    const online = () => setPhase("syncing")
    window.addEventListener("offline", offline)
    window.addEventListener("online", online)
    return () => {
      window.removeEventListener("offline", offline)
      window.removeEventListener("online", online)
    }
  }, [])

  // Synced once nothing has loaded for a moment.
  React.useEffect(() => {
    if (phase !== "syncing" || fetching > 0) return
    const done = setTimeout(() => setPhase("idle"), SETTLED_MS)
    return () => clearTimeout(done)
  }, [phase, fetching])

  // The toast for the phase.
  React.useEffect(() => {
    if (phase === "idle") return
    const id = toast.add(
      phase === "offline"
        ? {
            title: "You're offline",
            description: "Showing what's saved on this device. It syncs when you're back online.",
            type: "warning",
            timeout: 0,
          }
        : {
            title: "Syncing your data",
            description: "Showing what's saved on this device while the latest comes in.",
            type: "loading",
            timeout: 0,
          },
    )
    return () => toast.close(id)
  }, [phase])

  return null
}
