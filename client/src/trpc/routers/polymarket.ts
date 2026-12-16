import { z } from "zod"

import type { PredictionPosition } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** The user's Polymarket paper positions, and selling one by hand. */
export const polymarketRouter = createTRPCRouter({
  /** GET /integrations/polymarket/positions: open ones with their value now, then the latest closed. */
  positions: protectedProcedure.query(({ ctx }) =>
    backend<{ open: PredictionPosition[]; closed: PredictionPosition[] }>("/integrations/polymarket/positions", {
      token: ctx.accessToken,
    }),
  ),

  /** POST /integrations/polymarket/positions/:id/sell: sold whole at the book's bids. */
  sell: protectedProcedure.input(z.object({ id: z.uuid() })).mutation(({ ctx, input }) =>
    backend<{ position: PredictionPosition }>(`/integrations/polymarket/positions/${input.id}/sell`, {
      method: "POST",
      token: ctx.accessToken,
    }),
  ),
})
