import { z } from "zod"

import { backend } from "@/server/backend"
import type { TradeOrder } from "@/lib/api/types"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** The user's orders in an organisation: what agents placed for them that fills later. */
export const ordersRouter = createTRPCRouter({
  /** GET /organisations/:organisationId/orders */
  list: protectedProcedure
    .input(z.object({ organisationId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<TradeOrder[]>(`/organisations/${input.organisationId}/orders`, { token: ctx.accessToken }),
    ),

  /** POST /organisations/:organisationId/orders/:id/cancel: cancels an open order from the user's wallet. */
  cancel: protectedProcedure
    .input(z.object({ organisationId: z.uuid(), id: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<TradeOrder>(`/organisations/${input.organisationId}/orders/${input.id}/cancel`, {
        method: "POST",
        token: ctx.accessToken,
      }),
    ),
})
