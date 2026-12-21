import { z } from "zod"

import type { TradingStrategy } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const organisation = z.object({ organisationId: z.uuid() })
const base = (organisationId: string) => `/organisations/${organisationId}/trading-strategies`
const brief = z.string().trim().max(600, "Keep each role's description under 600 characters.")

/** Strategies to start a trading session from: makbots' templates, and the user's own. The backend checks the limits. */
export const tradingStrategiesRouter = createTRPCRouter({
  list: protectedProcedure
    .input(organisation)
    .query(({ ctx, input }) => backend<TradingStrategy[]>(base(input.organisationId), { token: ctx.accessToken })),

  /** Saves a session's setup as the user's own. */
  save: protectedProcedure
    .input(
      organisation.extend({
        name: z.string().trim().min(1, "Give it a name.").max(80, "Keep the name under 80 characters."),
        summary: z.string().trim().max(200, "Keep the description under 200 characters.").optional(),
        budgetUsd: z.number().positive(),
        minutes: z.number().int().positive(),
        rules: z.object({
          markets: z.array(z.string().trim().min(1).max(40)).max(12),
          maxLeverage: z.number().int().positive(),
          stopLossPercent: z.number().positive(),
          maxOpenPositions: z.number().int().positive(),
          maxTradePercent: z.number().positive(),
          maxDrawdownPercent: z.number().positive(),
          riskLevel: z.number().int().min(0).max(100).optional(),
        }),
        briefs: z.object({ scout: brief, analyst: brief, risk: brief, trader: brief }).partial(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<TradingStrategy>(base(organisationId), { method: "POST", body, token: ctx.accessToken }),
    ),

  remove: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await backend<void>(`${base(input.organisationId)}/${input.id}`, { method: "DELETE", token: ctx.accessToken })
      return { deleted: true as const }
    }),
})
