import type { LimitlessAccount } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** The user's live Limitless account: made by makbots, as a partner, for their Privy wallet. Bets and rules: the predictions router. */
export const limitlessRouter = createTRPCRouter({
  /** GET /integrations/limitless/account */
  account: protectedProcedure.query(({ ctx }) =>
    backend<LimitlessAccount>("/integrations/limitless/account", { token: ctx.accessToken }),
  ),

  /** POST /integrations/limitless/account: makes (or finds again) the account for the Privy wallet. */
  connect: protectedProcedure.mutation(({ ctx }) =>
    backend<LimitlessAccount>("/integrations/limitless/account", { method: "POST", token: ctx.accessToken }),
  ),

  /** DELETE /integrations/limitless/account: forgets it here; it and the wallet's funds stay the user's. */
  disconnect: protectedProcedure.mutation(({ ctx }) =>
    backend<{ disconnected: true }>("/integrations/limitless/account", { method: "DELETE", token: ctx.accessToken }),
  ),
})
