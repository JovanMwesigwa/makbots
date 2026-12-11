import { z } from "zod"

import type { SlackStatus } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const organisation = z.object({ organisationId: z.uuid() })
const base = (organisationId: string) => `/organisations/${organisationId}/slack`

/** The user's own Slack app, answered by one of their agents (GET/PUT/PATCH/DELETE …/slack). */
export const slackRouter = createTRPCRouter({
  /** null until it's connected. */
  status: protectedProcedure
    .input(organisation)
    .query(async ({ ctx, input }) =>
      (await backend<SlackStatus | null>(base(input.organisationId), { token: ctx.accessToken })) ?? null,
    ),

  /** Connects the app by its two keys. */
  connect: protectedProcedure
    .input(
      organisation.extend({
        agentId: z.uuid(),
        botToken: z
          .string()
          .trim()
          .regex(/^xoxb-[A-Za-z0-9-]{20,250}$/, 'That doesn\'t look like a bot key. It starts with xoxb- ("Bot User OAuth Token").'),
        appToken: z
          .string()
          .trim()
          .regex(
            /^xapp-[A-Za-z0-9-]{20,250}$/,
            'That doesn\'t look like a connection key. It starts with xapp- ("App-Level Token").',
          ),
        timeZone: z.string().min(1).max(64),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<SlackStatus>(base(organisationId), { method: "PUT", body, token: ctx.accessToken }),
    ),

  /** Another agent answers from now on. */
  setAgent: protectedProcedure
    .input(organisation.extend({ agentId: z.uuid() }))
    .mutation(({ ctx, input: { organisationId, agentId } }) =>
      backend<SlackStatus>(base(organisationId), { method: "PATCH", body: { agentId }, token: ctx.accessToken }),
    ),

  disconnect: protectedProcedure.input(organisation).mutation(async ({ ctx, input }) => {
    await backend(base(input.organisationId), { method: "DELETE", token: ctx.accessToken })
    return { ok: true as const }
  }),
})
