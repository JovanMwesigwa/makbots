import { cookies } from "next/headers"

import type { Agent, AppSettings, Organisation, OrganisationRole, Workspace } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { ACTIVE_ORGANISATION_COOKIE } from "@/server/session-cookies"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/**
 * The dashboard's data in one call: the active organisation (the one picked
 * in Settings → Organisations, else the first), the user's role in it, its
 * agents and its settings. null when the user has no organisation yet
 * (→ onboarding).
 */
export const workspaceRouter = createTRPCRouter({
  get: protectedProcedure.query(async ({ ctx }): Promise<Workspace | null> => {
    const token = ctx.accessToken
    const organisations = await backend<(Organisation & { role: OrganisationRole })[]>("/organisations", { token })
    const activeId = (await cookies()).get(ACTIVE_ORGANISATION_COOKIE)?.value
    // Only an organisation the user belongs to; a stale cookie falls back to the first.
    const active = organisations.find((o) => o.id === activeId) ?? organisations[0]
    if (!active) return null
    const { role, ...organisation } = active
    const [agents, settings] = await Promise.all([
      backend<Agent[]>(`/organisations/${organisation.id}/agents`, { token }),
      backend<AppSettings>(`/organisations/${organisation.id}/settings`, { token }),
    ])
    return { organisation, role, agents, settings }
  }),
})
