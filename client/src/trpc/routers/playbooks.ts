import { z } from "zod"

import { backend } from "@/server/backend"
import type { Playbook, PlaybookEvent, PlaybookInfo, PlaybookRun, StepApp } from "@/lib/api/types"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const ids = { organisationId: z.uuid(), id: z.uuid() }
/** The fill-in sentence's values: checked by the backend against the playbook. */
const settings = z.record(z.string(), z.union([z.string().max(120), z.number(), z.array(z.string().max(30)).max(10)]))

const token = z.enum(["ETH", "BTC", "SOL"])
/** After each report: the steps, each an app of the user's and what to do with it. */
const delivery = {
  steps: z
    .array(z.object({ app: z.string().min(1).max(40), instruction: z.string().max(500) }))
    .max(5)
    .optional(),
}
/** A playbook of the user's own: checked in full by the backend. */
const custom = {
  name: z.string().trim().min(1).max(80),
  summary: z.string().trim().max(200).optional(),
  definition: z.object({
    trigger: z.union([
      z.object({
        kind: z.literal("schedule"),
        repeat: z.enum(["daily", "weekly", "monthly", "interval"]),
        time: z.string().max(5).optional(),
        days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
        dayOfMonth: z.number().int().min(1).max(28).optional(),
        everyMinutes: z.number().int().optional(),
      }),
      z.object({ kind: z.literal("price"), token, move: z.enum(["below", "above", "falls", "rises"]), value: z.number() }),
    ]),
    conditions: z.array(z.object({ token, op: z.enum(["below", "above"]), usd: z.number() })).max(3),
    action: z.union([
      z.object({ kind: z.literal("buy"), token, amountUsd: z.number() }),
      z.object({ kind: z.literal("sell"), token, percent: z.number() }),
      z.object({ kind: z.literal("alert"), note: z.string().max(280).optional() }),
    ]),
    monthlyBudgetUsd: z.number().nullable(),
    after: z.enum(["keep", "stop"]),
    timeZone: z.string().min(1).max(64),
  }),
}

/** Playbooks: ready-made strategies given to agents. */
export const playbooksRouter = createTRPCRouter({
  /** GET /organisations/:organisationId/playbooks/catalog */
  catalog: protectedProcedure
    .input(z.object({ organisationId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<PlaybookInfo[]>(`/organisations/${input.organisationId}/playbooks/catalog`, { token: ctx.accessToken }),
    ),

  /** GET /organisations/:organisationId/playbooks/apps: the apps steps after a report can use. */
  apps: protectedProcedure
    .input(z.object({ organisationId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<StepApp[]>(`/organisations/${input.organisationId}/playbooks/apps`, { token: ctx.accessToken }),
    ),

  /** GET /organisations/:organisationId/playbooks */
  list: protectedProcedure
    .input(z.object({ organisationId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<Playbook[]>(`/organisations/${input.organisationId}/playbooks`, { token: ctx.accessToken }),
    ),

  /** POST /organisations/:organisationId/playbooks: gives one to an agent (practice unless a trading one says otherwise). */
  start: protectedProcedure
    .input(
      z.object({
        organisationId: z.uuid(),
        agentId: z.uuid(),
        template: z.string().min(1).max(64),
        settings: settings.optional(),
        name: z.string().max(80).optional(),
        /** Trading ones: inform (never trades), practice (paper) or live (real money, within the agent's rules). */
        mode: z.enum(["inform", "practice", "live"]).optional(),
        ...delivery,
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<Playbook>(`/organisations/${organisationId}/playbooks`, { method: "POST", body, token: ctx.accessToken }),
    ),

  /** POST /organisations/:organisationId/playbooks/custom: builds one of the user's own. */
  createCustom: protectedProcedure
    .input(z.object({ organisationId: z.uuid(), ...custom }))
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<PlaybookInfo>(`/organisations/${organisationId}/playbooks/custom`, {
        method: "POST",
        body,
        token: ctx.accessToken,
      }),
    ),

  /** PATCH /organisations/:organisationId/playbooks/custom/:id */
  updateCustom: protectedProcedure
    .input(z.object({ ...ids, ...custom }))
    .mutation(({ ctx, input: { organisationId, id, ...body } }) =>
      backend<PlaybookInfo>(`/organisations/${organisationId}/playbooks/custom/${id}`, {
        method: "PATCH",
        body,
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /organisations/:organisationId/playbooks/custom/:id: running ones carry on. */
  removeCustom: protectedProcedure
    .input(z.object(ids))
    .mutation(({ ctx, input: { organisationId, id } }) =>
      backend<void>(`/organisations/${organisationId}/playbooks/custom/${id}`, {
        method: "DELETE",
        token: ctx.accessToken,
      }),
    ),

  /** PATCH /organisations/:organisationId/playbooks/:id: pauses, resumes or changes it. */
  update: protectedProcedure
    .input(
      z.object({
        ...ids,
        paused: z.boolean().optional(),
        settings: settings.optional(),
        /** For one of the user's own: what it does, in full (checked by the backend). */
        definition: z.record(z.string(), z.unknown()).optional(),
        name: z.string().max(80).optional(),
        /** Trading ones: inform (never trades), practice (paper) or live (real money, within the agent's rules). */
        mode: z.enum(["inform", "practice", "live"]).optional(),
        ...delivery,
      }),
    )
    .mutation(({ ctx, input: { organisationId, id, definition, ...body } }) =>
      backend<Playbook>(`/organisations/${organisationId}/playbooks/${id}`, {
        method: "PATCH",
        body: { ...body, ...(definition && { settings: definition }) },
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /organisations/:organisationId/playbooks/:id */
  remove: protectedProcedure
    .input(z.object(ids))
    .mutation(({ ctx, input: { organisationId, id } }) =>
      backend<void>(`/organisations/${organisationId}/playbooks/${id}`, { method: "DELETE", token: ctx.accessToken }),
    ),

  /** POST /organisations/:organisationId/playbooks/:id/run: runs it now, whatever its timetable. */
  runNow: protectedProcedure
    .input(z.object(ids))
    .mutation(({ ctx, input: { organisationId, id } }) =>
      backend<PlaybookRun>(`/organisations/${organisationId}/playbooks/${id}/run`, {
        method: "POST",
        token: ctx.accessToken,
      }),
    ),

  /** GET /organisations/:organisationId/playbooks/:id/events */
  events: protectedProcedure
    .input(z.object(ids))
    .query(({ ctx, input: { organisationId, id } }) =>
      backend<PlaybookEvent[]>(`/organisations/${organisationId}/playbooks/${id}/events`, { token: ctx.accessToken }),
    ),
})
