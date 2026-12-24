"use client"

import * as React from "react"
import { QueryObserver, useQueryClient } from "@tanstack/react-query"
import posthog from "posthog-js"

import type { PublicUser } from "@/lib/api/types"
import { clearLocal } from "@/lib/local-cache"
import { useTRPC } from "@/trpc/client"

const isIdentified = () => posthog.get_property("$user_state") === "identified"

/** Signing out: what PostHog records next isn't this user's. An anonymous visitor keeps their id. */
export function resetPostHogIdentity() {
  if (isIdentified()) posthog.reset()
}

function identify(me: PublicUser | undefined) {
  if (!me?.id) return
  // Another account on this browser, without a sign-out in between.
  if (posthog.get_distinct_id() !== me.id) resetPostHogIdentity()
  posthog.identify(me.id, { email: me.email, name: me.name, role: me.role })
}

/**
 * In signed-in areas: tells PostHog who the user is (auth.me), however they
 * signed in, and again when their details change. Loads in an effect, so it
 * renders nothing on the server.
 */
export function PostHogIdentify() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  React.useEffect(() => {
    const observer = new QueryObserver(queryClient, trpc.auth.me.queryOptions())
    const unsubscribe = observer.subscribe((result) => identify(result.data))
    identify(observer.getCurrentResult().data)
    return unsubscribe
  }, [queryClient, trpc])
  return null
}

/** On sign in and sign up: a session that ended without signing out (it expired) is forgotten too. */
export function PostHogForget() {
  React.useEffect(() => {
    resetPostHogIdentity()
  }, [])
  return null
}

/** On the sign-in pages: what an earlier account saved on this device goes (lib/local-cache.ts). */
export function ForgetLocal() {
  React.useEffect(() => {
    void clearLocal()
  }, [])
  return null
}
