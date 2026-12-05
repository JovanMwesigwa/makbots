import type { AiProviderInfo } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** GET /ai/providers: the providers an organisation can connect (names, where to get a key). */
export const aiRouter = createTRPCRouter({
  providers: protectedProcedure.query(({ ctx }) => backend<AiProviderInfo[]>("/ai/providers", { token: ctx.accessToken })),
})
