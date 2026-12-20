import { z } from "zod"

import type { TeamChat } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const organisation = z.object({ organisationId: z.uuid() })
const base = (organisationId: string) => `/organisations/${organisationId}/team-chats`
const name = z.string().trim().min(1, "Give the group a name.").max(60, "Keep the name under 60 characters.")

/** The user's group chats with the agents: GET (the first made the first time), POST, PATCH, DELETE …/team-chats/:id. */
export const teamChatRouter = createTRPCRouter({
  /** Oldest first; empty when the organisation has no agents. */
  list: protectedProcedure
    .input(organisation)
    .query(({ ctx, input }) => backend<TeamChat[]>(base(input.organisationId), { token: ctx.accessToken })),

  /** A new group, with the agents picked. */
  create: protectedProcedure
    .input(organisation.extend({ name, agentIds: z.array(z.uuid()).min(1, "Pick at least one agent.") }))
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<TeamChat>(base(organisationId), { method: "POST", body, token: ctx.accessToken }),
    ),

  /** Renames one, or changes who's in it. */
  update: protectedProcedure
    .input(
      organisation.extend({
        teamChatId: z.uuid(),
        name: name.optional(),
        agentIds: z.array(z.uuid()).min(1, "Keep at least one agent in the chat.").optional(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, teamChatId, ...body } }) =>
      backend<TeamChat>(`${base(organisationId)}/${teamChatId}`, { method: "PATCH", body, token: ctx.accessToken }),
    ),

  /** Deletes one: its messages and past trading sessions too. Refused while a session runs there. */
  remove: protectedProcedure
    .input(organisation.extend({ teamChatId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await backend<void>(`${base(input.organisationId)}/${input.teamChatId}`, {
        method: "DELETE",
        token: ctx.accessToken,
      })
      return { deleted: true as const }
    }),
})
