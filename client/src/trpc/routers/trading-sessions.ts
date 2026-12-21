import { z } from "zod"

import type { TradingSession, TradingSessionSummary } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const organisation = z.object({ organisationId: z.uuid() })
const group = organisation.extend({ teamChatId: z.uuid() })
const base = (organisationId: string) => `/organisations/${organisationId}/trading-sessions`
const rules = z.object({
  markets: z.array(z.string().trim().min(1).max(40)).max(12),
  maxLeverage: z.number().int().positive(),
  stopLossPercent: z.number().positive(),
  maxOpenPositions: z.number().int().positive(),
  maxTradePercent: z.number().positive(),
  maxDrawdownPercent: z.number().positive(),
  riskLevel: z.number().int().min(0).max(100).optional(),
})
const briefs = z.record(z.uuid(), z.string().trim().max(600, "Keep each role's description under 600 characters."))

/** Trading sessions in the user's group chats: the latest, past ones, start and stop. The backend checks the limits. */
export const tradingSessionsRouter = createTRPCRouter({
  /** A group chat's latest session (running or ended), or null. */
  current: protectedProcedure
    .input(group)
    .query(
      async ({ ctx, input }) =>
        (await backend<TradingSession | null>(`${base(input.organisationId)}/current?teamChatId=${input.teamChatId}`, {
          token: ctx.accessToken,
        })) ?? null,
    ),

  /** A group chat's sessions, newest first. */
  history: protectedProcedure
    .input(group)
    .query(({ ctx, input }) =>
      backend<TradingSessionSummary[]>(`${base(input.organisationId)}?teamChatId=${input.teamChatId}`, {
        token: ctx.accessToken,
      }),
    ),

  /** One of them in full (a past one, opened from the list). */
  get: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<TradingSession>(`${base(input.organisationId)}/${input.id}`, { token: ctx.accessToken }),
    ),

  start: protectedProcedure
    .input(
      group.extend({
        mode: z.enum(["paper", "live"]),
        budgetUsd: z.number().positive(),
        minutes: z.number().int().positive(),
        rules,
        roles: z.record(z.uuid(), z.enum(["scout", "analyst", "risk", "trader"])),
        /** What each agent is there to do, in the user's words. */
        briefs,
        timeZone: z.string().min(1).max(64),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<TradingSession>(base(organisationId), { method: "POST", body, token: ctx.accessToken }),
    ),

  /** Changes a running one: its limits and risk level, the agents' words, how long it runs (from its start). */
  update: protectedProcedure
    .input(
      organisation.extend({
        id: z.uuid(),
        rules: rules.optional(),
        roles: z.record(z.uuid(), z.enum(["scout", "analyst", "risk", "trader"])).optional(),
        briefs: briefs.optional(),
        minutes: z.number().int().positive().optional(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, id, ...body } }) =>
      backend<TradingSession>(`${base(organisationId)}/${id}`, { method: "PATCH", body, token: ctx.accessToken }),
    ),

  /** Deletes it and its part of the group chat (stopped first, its positions closed, if it's running). */
  remove: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await backend<void>(`${base(input.organisationId)}/${input.id}`, { method: "DELETE", token: ctx.accessToken })
      return { deleted: true as const }
    }),


  /** Ends it now: every position it holds is closed. */
  stop: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<TradingSession>(`${base(input.organisationId)}/${input.id}/stop`, {
        method: "POST",
        token: ctx.accessToken,
      }),
    ),

  /** Pauses a running session: no trading and its clock stopped; positions kept with their stops. */
  pause: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<TradingSession>(`${base(input.organisationId)}/${input.id}/pause`, {
        method: "POST",
        token: ctx.accessToken,
      }),
    ),

  /** Continues a paused session; its end moves by the time it was paused. */
  continue: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<TradingSession>(`${base(input.organisationId)}/${input.id}/continue`, {
        method: "POST",
        token: ctx.accessToken,
      }),
    ),

  /** Picks a stopped (or failed) session up again, for the time it had left. */
  resume: protectedProcedure
    .input(organisation.extend({ id: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<TradingSession>(`${base(input.organisationId)}/${input.id}/resume`, {
        method: "POST",
        token: ctx.accessToken,
      }),
    ),
})
