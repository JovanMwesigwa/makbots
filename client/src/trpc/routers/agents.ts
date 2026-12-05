import { z } from "zod"

import { AI_PROVIDER_IDS, APPROVAL_MODES, type Agent, type ApprovalMode } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const TOOL_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
/** Same keys as the backend's CHARACTERS (and lib/agents). */
const CHARACTER = z.enum(["mak", "riko", "lilo", "tuki", "lumi", "koko", "momo", "nori", "boki", "pipi", "tiko", "miko"])

/** Hiring, changing and deleting an organisation's agents (ADMIN). Same limits as the backend DTO. */
export const agentsRouter = createTRPCRouter({
  /** POST /organisations/:id/agents: a new agent, last in the list. */
  create: protectedProcedure
    .input(
      z
        .object({
          organisationId: z.uuid(),
          name: z.string().trim().min(1, "Give the agent a name.").max(50, "Keep it under 50 characters."),
          role: z.string().trim().min(1, "Say what their job is.").max(100, "Keep it under 100 characters."),
          avatar: CHARACTER,
          instructions: z.string().max(20_000, "Keep it under 20,000 characters.").optional(),
          tools: z.array(z.string().regex(TOOL_KEY, "Use lowercase letters, digits, _ or -.")).max(50).optional(),
          // Both, or neither for the organisation default.
          aiProvider: z.enum(AI_PROVIDER_IDS).nullable().optional(),
          model: z.string().regex(MODEL_ID).nullable().optional(),
        })
        .refine((v) => (v.aiProvider == null) === (v.model == null), {
          message: "Set the provider and model together.",
          path: ["model"],
        }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<Agent>(`/organisations/${organisationId}/agents`, { method: "POST", body, token: ctx.accessToken }),
    ),

  update: protectedProcedure
    .input(
      z
        .object({
          organisationId: z.uuid(),
          agentId: z.uuid(),
          name: z.string().trim().min(1, "Give the agent a name.").max(50, "Keep it under 50 characters.").optional(),
          role: z.string().trim().min(1, "Say what the agent does.").max(100, "Keep it under 100 characters.").optional(),
          instructions: z.string().max(20_000, "Keep it under 20,000 characters.").optional(),
          memory: z.string().max(50_000, "Keep it under 50,000 characters.").optional(),
          tools: z.array(z.string().regex(TOOL_KEY, "Use lowercase letters, digits, _ or -.")).max(50).optional(),
          // Set together: both values, or both null for the organisation default.
          avatar: CHARACTER.optional(),
          aiProvider: z.enum(AI_PROVIDER_IDS).nullable().optional(),
          model: z.string().regex(MODEL_ID).nullable().optional(),
        })
        .refine((v) => (v.aiProvider === undefined) === (v.model === undefined), {
          message: "Set the provider and model together.",
          path: ["model"],
        }),
    )
    .mutation(({ ctx, input: { organisationId, agentId, ...body } }) =>
      backend<Agent>(`/organisations/${organisationId}/agents/${agentId}`, {
        method: "PATCH",
        body,
        token: ctx.accessToken,
      }),
    ),

  /** GET …/agents/:agentId/approvals: whether the agent asks you before acting (your own choice). */
  approvalMode: protectedProcedure
    .input(z.object({ organisationId: z.uuid(), agentId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<{ mode: ApprovalMode }>(`/organisations/${input.organisationId}/agents/${input.agentId}/approvals`, {
        token: ctx.accessToken,
      }),
    ),

  /** PUT …/agents/:agentId/approvals: any member, for themselves. Sensitive actions always ask. */
  setApprovalMode: protectedProcedure
    .input(z.object({ organisationId: z.uuid(), agentId: z.uuid(), mode: z.enum(APPROVAL_MODES) }))
    .mutation(({ ctx, input: { organisationId, agentId, mode } }) =>
      backend<{ mode: ApprovalMode }>(`/organisations/${organisationId}/agents/${agentId}/approvals`, {
        method: "PUT",
        body: { mode },
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /organisations/:id/agents/:agentId (ADMIN). Its conversations go with it. */
  delete: protectedProcedure
    .input(z.object({ organisationId: z.uuid(), agentId: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<void>(`/organisations/${input.organisationId}/agents/${input.agentId}`, {
        method: "DELETE",
        token: ctx.accessToken,
      }),
    ),
})
