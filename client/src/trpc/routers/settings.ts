import { z } from "zod"

import { AI_PROVIDER_IDS, type AppSettings, type ProviderModelList } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
const provider = z.enum(AI_PROVIDER_IDS)
const organisationId = z.uuid()
const path = (id: string) => `/organisations/${id}/settings`

/**
 * An organisation's AI settings: /organisations/:id/settings. Members read,
 * ADMINs change. The settings themselves arrive with workspace.get.
 */
export const settingsRouter = createTRPCRouter({
  /** The models each connected provider offers the organisation's key (asked live, cached 10 min). */
  models: protectedProcedure
    .input(z.object({ organisationId }))
    .query(({ ctx, input }) => backend<ProviderModelList[]>(`${path(input.organisationId)}/models`, { token: ctx.accessToken })),

  /** The default provider and model, set together (both null clears it). */
  update: protectedProcedure
    .input(
      z.object({
        organisationId,
        defaultAiProvider: provider.nullable(),
        defaultModel: z.string().regex(MODEL_ID, "Use the model id exactly as the provider writes it.").nullable(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<AppSettings>(path(organisationId), { method: "PATCH", body, token: ctx.accessToken }),
    ),

  /** Adds or replaces a provider's API key (stored encrypted; only its last 4 characters come back). */
  setKey: protectedProcedure
    .input(
      z.object({
        organisationId,
        provider,
        apiKey: z
          .string()
          .trim()
          .min(8, "That looks too short for an API key.")
          .max(512)
          .regex(/^\S+$/, "Keys don't contain spaces."),
      }),
    )
    .mutation(({ ctx, input: { organisationId, provider, apiKey } }) =>
      backend<AppSettings>(`${path(organisationId)}/providers/${provider}/key`, {
        method: "PUT",
        body: { apiKey },
        token: ctx.accessToken,
      }),
    ),

  removeKey: protectedProcedure
    .input(z.object({ organisationId, provider }))
    .mutation(async ({ ctx, input }) => {
      await backend<void>(`${path(input.organisationId)}/providers/${input.provider}/key`, {
        method: "DELETE",
        token: ctx.accessToken,
      })
    }),
})
