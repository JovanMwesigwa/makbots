"use client"

import { useSuspenseQuery } from "@tanstack/react-query"

import { useWorkspace } from "@/components/agents/use-workspace"
import type { Member, Organisation, PublicUser } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/**
 * What the settings pages read, from the backend: the signed-in user
 * (GET /auth/me), the active organisation and their role in it (the
 * workspace). Suspends until the user is loaded: each page sits in a
 * Suspense boundary.
 */
export function useSettings(): { me: PublicUser; organisation: Organisation; canManage: boolean } {
  const trpc = useTRPC()
  const { organisation, role } = useWorkspace()
  const { data: me } = useSuspenseQuery(trpc.auth.me.queryOptions())
  return { me, organisation, canManage: role === "ADMIN" }
}

/** The active organisation's members (GET /organisations/:id/members), oldest first. Suspends. */
export function useMembers(): Member[] {
  const trpc = useTRPC()
  const { organisation } = useWorkspace()
  const { data } = useSuspenseQuery(trpc.organisations.members.queryOptions({ organisationId: organisation.id }))
  return data
}
