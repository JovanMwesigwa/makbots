import { z } from "zod"

import type { AgentActivity } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const input = z.object({ organisationId: z.uuid() })

/**
 * What each agent of the organisation is up to for the signed-in user
 * (working, needs you, done, ready): the sidebar's statuses. Live over
 * Inngest Realtime with `realtimeToken`.
 */
export const activityRouter = createTRPCRouter({
  list: protectedProcedure
    .input(input)
    .query(({ ctx, input }) =>
      backend<AgentActivity[]>(`/organisations/${input.organisationId}/activity`, { token: ctx.accessToken }),
    ),

  /** Read access to the user's own activity channel. A mutation: a fresh token each time. */
  realtimeToken: protectedProcedure
    .input(input)
    .mutation(({ ctx, input }) =>
      backend<{ key: string; apiBaseUrl?: string; channel: string; topic: "agent" }>(
        `/organisations/${input.organisationId}/activity/realtime-token`,
        { token: ctx.accessToken },
      ),
    ),
})
