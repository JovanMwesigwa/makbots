import { z } from "zod"

import type { TeamChat } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const organisation = z.object({ organisationId: z.uuid() })
const base = (organisationId: string) => `/organisations/${organisationId}/team-chat`

/** The user's group chat with the agents ("Team talk"): GET (made the first time) and PATCH …/team-chat. */
export const teamChatRouter = createTRPCRouter({
  /** null when the organisation has no agents. */
  get: protectedProcedure
    .input(organisation)
    .query(
      async ({ ctx, input }) =>
        (await backend<TeamChat | null>(base(input.organisationId), { token: ctx.accessToken })) ?? null,
    ),

  /** Renames it, or changes who's in it. */
  update: protectedProcedure
    .input(
      organisation.extend({
        name: z.string().trim().min(1, "Give the chat a name.").max(60, "Keep the name under 60 characters.").optional(),
        agentIds: z.array(z.uuid()).min(1, "Keep at least one agent in the chat.").optional(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<TeamChat>(base(organisationId), { method: "PATCH", body, token: ctx.accessToken }),
    ),
})
