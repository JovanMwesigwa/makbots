import { z } from "zod"

import type {
  AgentPerpsRules,
  ClosedPerp,
  CandleBar,
  CandleSummary,
  IdeaLivePlan,
  PerpAccount,
  PerpBook,
  PerpExchange,
  PerpMarket,
  PerpsRules,
  PerpsStrategy,
} from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const USD = /^\d+(\.\d{1,2})?$/
const MARKET = z.string().min(1).max(40)
const PRICE = /^\d+(\.\d+)?$/
/** An idea on a card in the chat. */
const IDEA = z.object({ messageId: z.uuid(), toolCallId: z.string().min(1).max(200), ideaId: z.string().min(1).max(80) })

const RULES = z.object({
  markets: z.array(MARKET).min(1).max(50),
  sides: z.enum(["both", "long", "short"]),
  marginMode: z.enum(["cross", "isolated"]),
  maxLeverage: z.number().int().min(1).max(100),
  maxPositionUsd: z.string().regex(USD),
  maxTotalUsd: z.string().regex(USD),
  maxOpenPositions: z.number().int().min(1).max(50),
  dailyLossUsd: z.string().regex(USD),
  requireStopLoss: z.boolean(),
  maxLossPerTradeUsd: z.string().regex(USD).nullable(),
  strategy: z.string().max(2000).nullable(),
  paused: z.boolean(),
  autonomy: z.enum(["autopilot", "ask"]),
})

/** The user's Hyperliquid account: positions and orders, closing by hand, and each agent's trading rules. */
export const hyperliquidRouter = createTRPCRouter({
  /** GET /integrations/hyperliquid/account: null without a Privy wallet. */
  account: protectedProcedure.query(({ ctx }) =>
    backend<{ account: PerpAccount | null }>("/integrations/hyperliquid/account", { token: ctx.accessToken }),
  ),

  /** GET /integrations/hyperliquid/positions/closed: the latest closed positions, with how each turned out. */
  closedPositions: protectedProcedure.query(({ ctx }) =>
    backend<ClosedPerp[]>("/integrations/hyperliquid/positions/closed", { token: ctx.accessToken }),
  ),

  /** GET /integrations/hyperliquid/markets/all: every exchange's markets, and the exchanges' names. */
  allMarkets: protectedProcedure.query(({ ctx }) =>
    backend<{ exchanges: PerpExchange[]; markets: PerpMarket[] }>("/integrations/hyperliquid/markets/all", {
      token: ctx.accessToken,
    }),
  ),

  /** GET /integrations/hyperliquid/markets?dex= */
  markets: protectedProcedure
    .input(z.object({ dex: z.string().max(20).default("") }))
    .query(({ ctx, input }) =>
      backend<PerpMarket[]>(`/integrations/hyperliquid/markets?dex=${encodeURIComponent(input.dex)}`, {
        token: ctx.accessToken,
      }),
    ),

  /** GET /integrations/hyperliquid/candles?market=&interval=&count= : price history and what it says. */
  candles: protectedProcedure
    .input(
      z.object({
        market: MARKET,
        interval: z.enum(["5m", "15m", "1h", "4h", "1d"]),
        count: z.number().int().min(20).max(300).default(150),
      }),
    )
    .query(({ ctx, input }) =>
      backend<{ market: string; interval: string; candles: CandleBar[]; summary: CandleSummary | null }>(
        `/integrations/hyperliquid/candles?market=${encodeURIComponent(input.market)}&interval=${input.interval}&count=${input.count}`,
        { token: ctx.accessToken },
      ),
    ),

  /** GET /integrations/hyperliquid/book?market= : the best levels each side, now. */
  book: protectedProcedure.input(z.object({ market: MARKET })).query(({ ctx, input }) =>
    backend<PerpBook>(`/integrations/hyperliquid/book?market=${encodeURIComponent(input.market)}`, {
      token: ctx.accessToken,
    }),
  ),

  /** GET /integrations/hyperliquid/rules: the agents with access, and each one's rules. */
  rules: protectedProcedure.query(({ ctx }) =>
    backend<AgentPerpsRules[]>("/integrations/hyperliquid/rules", { token: ctx.accessToken }),
  ),

  /** PUT /integrations/hyperliquid/rules/:agentId */
  setRules: protectedProcedure
    .input(z.object({ agentId: z.uuid(), rules: RULES }))
    .mutation(({ ctx, input }) =>
      backend<{ rules: PerpsRules }>(`/integrations/hyperliquid/rules/${input.agentId}`, {
        method: "PUT",
        body: input.rules,
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /integrations/hyperliquid/rules/:agentId: it can't open positions until they're set again. */
  clearRules: protectedProcedure.input(z.object({ agentId: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ rules: null }>(`/integrations/hyperliquid/rules/${input.agentId}`, {
      method: "DELETE",
      token: ctx.accessToken,
    }),
  ),

  /** GET /integrations/hyperliquid/strategies: the strategies agents set up, newest first. */
  strategies: protectedProcedure.query(({ ctx }) =>
    backend<{ strategies: PerpsStrategy[] }>("/integrations/hyperliquid/strategies", { token: ctx.accessToken }),
  ),

  /** POST /integrations/hyperliquid/strategies/:id/cancel */
  cancelStrategy: protectedProcedure.input(z.object({ id: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ cancelled: boolean; status: string; note?: string }>(
      `/integrations/hyperliquid/strategies/${input.id}/cancel`,
      { method: "POST", token: ctx.accessToken },
    ),
  ),

  /** POST /integrations/hyperliquid/ideas/start: a trade idea from its card in the chat, on paper or live (the tap approves it). */
  startIdea: protectedProcedure
    .input(
      z.object({
        messageId: z.uuid(),
        toolCallId: z.string().min(1).max(200),
        ideaId: z.string().min(1).max(80),
        paper: z.boolean(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<{ already: boolean; strategy: PerpsStrategy }>("/integrations/hyperliquid/ideas/start", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      }),
    ),

  /** POST /integrations/hyperliquid/ideas/live-plan: what starting an idea live needs now (a wallet, margin, a deposit). */
  livePlan: protectedProcedure.input(IDEA).query(({ ctx, input }) =>
    backend<IdeaLivePlan>("/integrations/hyperliquid/ideas/live-plan", { method: "POST", body: input, token: ctx.accessToken }),
  ),

  /** POST /integrations/hyperliquid/ideas/fund: moves the USDC an idea's live start needs to Hyperliquid (the tap approves it). */
  fundIdea: protectedProcedure.input(IDEA).mutation(({ ctx, input }) =>
    backend<{ deposited?: string; arrives?: string; already?: boolean }>("/integrations/hyperliquid/ideas/fund", {
      method: "POST",
      body: input,
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/hyperliquid/pause: no new positions for any agent (or again allowed). */
  pause: protectedProcedure.input(z.object({ paused: z.boolean() })).mutation(({ ctx, input }) =>
    backend<{ paused: boolean; agents: number }>("/integrations/hyperliquid/pause", {
      method: "POST",
      body: input,
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/hyperliquid/positions/open: the user opens a position themselves (they're the approver). */
  open: protectedProcedure
    .input(
      z.object({
        market: MARKET,
        side: z.enum(["long", "short"]),
        /** In USD, or (size) in the market's units: one of them. */
        sizeUsd: z.string().regex(USD).optional(),
        size: z.string().regex(PRICE).optional(),
        leverage: z.number().int().min(1).max(100),
        marginMode: z.enum(["cross", "isolated"]),
        limitPrice: z.string().regex(PRICE).optional(),
        takeProfit: z.string().regex(PRICE).optional(),
        stopLoss: z.string().regex(PRICE).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<
        | { status: "opened"; position: string; averagePrice: string; leverage: string; link: string }
        | { status: "waiting"; note: string; orderId: number; link: string }
      >("/integrations/hyperliquid/positions/open", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** POST /integrations/hyperliquid/positions/close */
  close: protectedProcedure
    .input(z.object({ market: MARKET, percent: z.number().min(1).max(100).optional() }))
    .mutation(({ ctx, input }) =>
      backend<{ closed: string; averagePrice: string; result: string }>("/integrations/hyperliquid/positions/close", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      }),
    ),

  /** POST /integrations/hyperliquid/positions/close-all */
  closeAll: protectedProcedure.mutation(({ ctx }) =>
    backend<{ closed: { market: string; error?: string }[] }>("/integrations/hyperliquid/positions/close-all", {
      method: "POST",
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/hyperliquid/positions/tpsl: "none" removes one. */
  setTpsl: protectedProcedure
    .input(
      z.object({
        market: MARKET,
        takeProfit: z.string().max(20).optional(),
        stopLoss: z.string().max(20).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<{ market: string; takeProfit: string; stopLoss: string }>("/integrations/hyperliquid/positions/tpsl", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      }),
    ),

  /** POST /integrations/hyperliquid/orders/cancel */
  cancel: protectedProcedure
    .input(z.object({ market: MARKET, orderId: z.number().int().min(0) }))
    .mutation(({ ctx, input }) =>
      backend<{ cancelled: string }>("/integrations/hyperliquid/orders/cancel", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      }),
    ),
})
