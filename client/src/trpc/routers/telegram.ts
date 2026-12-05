import { z } from "zod"

import type { TelegramStatus } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const organisation = z.object({ organisationId: z.uuid() })
const base = (organisationId: string) => `/organisations/${organisationId}/telegram`

/** The user's own Telegram bot, answered by one of their agents (GET/PUT/PATCH/DELETE …/telegram). */
export const telegramRouter = createTRPCRouter({
  /** null until it's connected. */
  status: protectedProcedure
    .input(organisation)
    .query(async ({ ctx, input }) =>
      (await backend<TelegramStatus | null>(base(input.organisationId), { token: ctx.accessToken })) ?? null,
    ),

  /** Connects the bot with its key from BotFather. */
  connect: protectedProcedure
    .input(
      organisation.extend({
        agentId: z.uuid(),
        token: z
          .string()
          .trim()
          .regex(/^\d{5,20}:[A-Za-z0-9_-]{30,100}$/, "That doesn't look like a key from BotFather. It's like 123456789:AAH…"),
        timeZone: z.string().min(1).max(64),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<TelegramStatus>(base(organisationId), { method: "PUT", body, token: ctx.accessToken }),
    ),

  /** Another agent answers from now on. */
  setAgent: protectedProcedure
    .input(organisation.extend({ agentId: z.uuid() }))
    .mutation(({ ctx, input: { organisationId, agentId } }) =>
      backend<TelegramStatus>(base(organisationId), { method: "PATCH", body: { agentId }, token: ctx.accessToken }),
    ),

  disconnect: protectedProcedure.input(organisation).mutation(async ({ ctx, input }) => {
    await backend(base(input.organisationId), { method: "DELETE", token: ctx.accessToken })
    return { ok: true as const }
  }),
})
