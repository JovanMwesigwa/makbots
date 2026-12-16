import { z } from "zod"

import type { AgentPredictionRules, PolymarketAccount, PredictionPosition, PredictionRules } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const RULES = z.object({
  maxBetUsd: z.number().positive().max(100_000),
  maxDailyUsd: z.number().positive().max(100_000),
  maxOpenUsd: z.number().positive().max(100_000),
  autonomy: z.enum(["autopilot", "ask"]),
  paused: z.boolean().optional(),
})

/** The user's Polymarket bets (paper and live), their live account, and each agent's betting rules. */
export const polymarketRouter = createTRPCRouter({
  /** GET /integrations/polymarket/positions: open ones with their value now, then the latest closed. */
  positions: protectedProcedure.query(({ ctx }) =>
    backend<{ open: PredictionPosition[]; closed: PredictionPosition[] }>("/integrations/polymarket/positions", {
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/polymarket/positions/:id/sell: paper at the book's bids, live at market. */
  sell: protectedProcedure.input(z.object({ id: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ position: PredictionPosition }>(`/integrations/polymarket/positions/${input.id}/sell`, {
      method: "POST",
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/polymarket/bets: a bet from an odds card in the chat, on paper or live (the tap approves it). */
  bet: protectedProcedure
    .input(
      z.object({
        messageId: z.uuid(),
        toolCallId: z.string().min(1).max(200),
        marketId: z.string().regex(/^\d{1,12}$/),
        outcome: z.string().min(1).max(80),
        amountUsd: z.number().min(1).max(10_000),
        paper: z.boolean(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<{
        venue: string
        venueName: string
        paper: boolean
        position: PredictionPosition
        fill: { usd: number; shares: number; avgPrice: number; partial: boolean }
        addedTo: boolean
      }>("/integrations/polymarket/bets", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** GET /integrations/polymarket/account */
  account: protectedProcedure.query(({ ctx }) =>
    backend<PolymarketAccount>("/integrations/polymarket/account", { token: ctx.accessToken }),
  ),

  /** POST /integrations/polymarket/account: the user's Builder key; sets up their Deposit Wallet. */
  connect: protectedProcedure
    .input(
      z.object({
        key: z.string().trim().min(8).max(200),
        secret: z.string().trim().min(8).max(500),
        passphrase: z.string().trim().min(4).max(500),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<PolymarketAccount>("/integrations/polymarket/account", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /integrations/polymarket/account: forgets the key; the Deposit Wallet and its funds stay. */
  disconnect: protectedProcedure.mutation(({ ctx }) =>
    backend<{ disconnected: true }>("/integrations/polymarket/account", { method: "DELETE", token: ctx.accessToken }),
  ),

  /** GET /integrations/polymarket/rules: the agents with access, and each one's betting rules. */
  rules: protectedProcedure.query(({ ctx }) =>
    backend<AgentPredictionRules[]>("/integrations/polymarket/rules", { token: ctx.accessToken }),
  ),

  /** PUT /integrations/polymarket/rules/:agentId */
  setRules: protectedProcedure.input(z.object({ agentId: z.uuid(), rules: RULES })).mutation(({ ctx, input }) =>
    backend<{ rules: PredictionRules }>(`/integrations/polymarket/rules/${input.agentId}`, {
      method: "PUT",
      body: input.rules,
      token: ctx.accessToken,
    }),
  ),

  /** DELETE /integrations/polymarket/rules/:agentId: it can't bet real money until they're set again. */
  clearRules: protectedProcedure.input(z.object({ agentId: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ rules: null }>(`/integrations/polymarket/rules/${input.agentId}`, { method: "DELETE", token: ctx.accessToken }),
  ),

  /** POST /integrations/polymarket/rules/:agentId/pause */
  pause: protectedProcedure
    .input(z.object({ agentId: z.uuid(), paused: z.boolean() }))
    .mutation(({ ctx, input }) =>
      backend<{ paused: boolean }>(`/integrations/polymarket/rules/${input.agentId}/pause`, {
        method: "POST",
        body: { paused: input.paused },
        token: ctx.accessToken,
      }),
    ),
})
