import { z } from "zod"

import type {
  AgentPredictionRules,
  PredictionLegQuote,
  PredictionPosition,
  PredictionQuotes,
  PredictionRules,
  PredictionVenue,
} from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** A prediction venue's key: "polymarket", "limitless". */
const VENUE = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)

const LEG = z.object({
  venue: VENUE,
  marketId: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
  outcome: z.string().min(1).max(80),
})

const RULES = z.object({
  maxBetUsd: z.number().positive().max(100_000),
  maxDailyUsd: z.number().positive().max(100_000),
  maxOpenUsd: z.number().positive().max(100_000),
  autonomy: z.enum(["autopilot", "ask"]),
  paused: z.boolean().optional(),
})

/** The user's prediction bets on every venue (paper and live), and each agent's betting rules per venue. */
export const predictionsRouter = createTRPCRouter({
  /** GET /integrations/predictions/venues: each venue, and whether it takes live bets. */
  venues: protectedProcedure.query(({ ctx }) =>
    backend<PredictionVenue[]>("/integrations/predictions/venues", { token: ctx.accessToken }),
  ),

  /** POST /integrations/predictions/quotes: what an amount buys of the same bet on each venue now (reads only). */
  quotes: protectedProcedure
    .input(z.object({ legs: z.array(LEG).min(2).max(4), amountUsd: z.number().min(1).max(10_000) }))
    .query(({ ctx, input }) =>
      backend<PredictionQuotes>("/integrations/predictions/quotes", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** POST /integrations/predictions/bets/best: a bet from a compare card, placed where it buys the most (the tap approves it). */
  bestBet: protectedProcedure
    .input(
      z.object({
        messageId: z.uuid(),
        toolCallId: z.string().min(1).max(200),
        legs: z.array(LEG).min(1).max(4),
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
        route: PredictionLegQuote[] | null
      }>("/integrations/predictions/bets/best", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** GET /integrations/predictions/positions: open ones with their value now, then the latest closed. */
  positions: protectedProcedure.query(({ ctx }) =>
    backend<{ open: PredictionPosition[]; closed: PredictionPosition[] }>("/integrations/predictions/positions", {
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/predictions/positions/:id/sell: paper at the book's bids, live at market. */
  sell: protectedProcedure.input(z.object({ id: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ position: PredictionPosition }>(`/integrations/predictions/positions/${input.id}/sell`, {
      method: "POST",
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/predictions/bets: a bet from an odds card in the chat, on paper or live (the tap approves it). */
  bet: protectedProcedure
    .input(
      z.object({
        messageId: z.uuid(),
        toolCallId: z.string().min(1).max(200),
        marketId: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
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
      }>("/integrations/predictions/bets", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** GET /integrations/predictions/:venue/rules: the agents with access, and each one's betting rules. */
  rules: protectedProcedure.input(z.object({ venue: VENUE })).query(({ ctx, input }) =>
    backend<AgentPredictionRules[]>(`/integrations/predictions/${input.venue}/rules`, { token: ctx.accessToken }),
  ),

  /** PUT /integrations/predictions/:venue/rules/:agentId */
  setRules: protectedProcedure.input(z.object({ venue: VENUE, agentId: z.uuid(), rules: RULES })).mutation(({ ctx, input }) =>
    backend<{ rules: PredictionRules }>(`/integrations/predictions/${input.venue}/rules/${input.agentId}`, {
      method: "PUT",
      body: input.rules,
      token: ctx.accessToken,
    }),
  ),

  /** DELETE /integrations/predictions/:venue/rules/:agentId: it can't bet real money until they're set again. */
  clearRules: protectedProcedure.input(z.object({ venue: VENUE, agentId: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ rules: null }>(`/integrations/predictions/${input.venue}/rules/${input.agentId}`, { method: "DELETE", token: ctx.accessToken }),
  ),

  /** POST /integrations/predictions/:venue/rules/:agentId/pause */
  pause: protectedProcedure
    .input(z.object({ venue: VENUE, agentId: z.uuid(), paused: z.boolean() }))
    .mutation(({ ctx, input }) =>
      backend<{ paused: boolean }>(`/integrations/predictions/${input.venue}/rules/${input.agentId}/pause`, {
        method: "POST",
        body: { paused: input.paused },
        token: ctx.accessToken,
      }),
    ),
})
