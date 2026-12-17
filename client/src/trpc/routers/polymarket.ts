import { z } from "zod"

import type { PolymarketAccount } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** The user's live Polymarket account: their Builder key and Deposit Wallet. Bets and rules: the predictions router. */
export const polymarketRouter = createTRPCRouter({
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

})
