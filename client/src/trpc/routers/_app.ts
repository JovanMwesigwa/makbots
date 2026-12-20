import { baseProcedure, createTRPCRouter } from "@/trpc/init"
import { backend } from "@/server/backend"
import { activityRouter } from "@/trpc/routers/activity"
import { agentsRouter } from "@/trpc/routers/agents"
import { aiRouter } from "@/trpc/routers/ai"
import { authRouter } from "@/trpc/routers/auth"
import { conversationsRouter } from "@/trpc/routers/conversations"
import { hyperliquidRouter } from "@/trpc/routers/hyperliquid"
import { limitlessRouter } from "@/trpc/routers/limitless"
import { polymarketRouter } from "@/trpc/routers/polymarket"
import { predictionsRouter } from "@/trpc/routers/predictions"
import { integrationsRouter } from "@/trpc/routers/integrations"
import { organisationsRouter } from "@/trpc/routers/organisations"
import { ordersRouter } from "@/trpc/routers/orders"
import { playbooksRouter } from "@/trpc/routers/playbooks"
import { schedulesRouter } from "@/trpc/routers/schedules"
import { teamChatRouter } from "@/trpc/routers/team-chat"
import { slackRouter } from "@/trpc/routers/slack"
import { telegramRouter } from "@/trpc/routers/telegram"
import { tradingSessionsRouter } from "@/trpc/routers/trading-sessions"
import { tradingStrategiesRouter } from "@/trpc/routers/trading-strategies"
import { settingsRouter } from "@/trpc/routers/settings"
import { workspaceRouter } from "@/trpc/routers/workspace"

/**
 * The app's API for the browser. Each feature gets its own router file
 * (auth, organisations, agents, settings…) merged in here.
 */
export const appRouter = createTRPCRouter({
  auth: authRouter,
  workspace: workspaceRouter,
  organisations: organisationsRouter,
  agents: agentsRouter,
  ai: aiRouter,
  settings: settingsRouter,
  conversations: conversationsRouter,
  activity: activityRouter,
  integrations: integrationsRouter,
  schedules: schedulesRouter,
  orders: ordersRouter,
  hyperliquid: hyperliquidRouter,
  polymarket: polymarketRouter,
  limitless: limitlessRouter,
  predictions: predictionsRouter,
  playbooks: playbooksRouter,
  slack: slackRouter,
  telegram: telegramRouter,
  teamChat: teamChatRouter,
  tradingSessions: tradingSessionsRouter,
  tradingStrategies: tradingStrategiesRouter,
  system: createTRPCRouter({
    /** Is the NestJS API reachable? GET / on the backend. */
    health: baseProcedure.query(async () => {
      const message = await backend<string>("/")
      return { ok: true as const, message, checkedAt: new Date() }
    }),
  }),
})

export type AppRouter = typeof appRouter
