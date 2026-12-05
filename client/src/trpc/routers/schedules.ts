import { z } from "zod"

import { backend } from "@/server/backend"
import type { Schedule, ScheduleRun } from "@/lib/api/types"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const TIMING = {
  repeat: z.enum(["once", "interval", "daily", "weekdays", "weekly", "monthly"]),
  runAt: z.iso.datetime({ offset: true }).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
  /** interval: 1 minute to 7 days. */
  everyMinutes: z.number().int().min(1).max(7 * 24 * 60).optional(),
  timeZone: z.string().min(1).max(64),
}

const ids = { organisationId: z.uuid(), id: z.uuid() }

/** The user's schedules in an organisation: what their agents do on a timetable. */
export const schedulesRouter = createTRPCRouter({
  /** GET /organisations/:organisationId/schedules */
  list: protectedProcedure
    .input(z.object({ organisationId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<Schedule[]>(`/organisations/${input.organisationId}/schedules`, { token: ctx.accessToken }),
    ),

  /** POST /organisations/:organisationId/schedules */
  create: protectedProcedure
    .input(
      z.object({
        organisationId: z.uuid(),
        agentId: z.uuid(),
        name: z.string().trim().min(1).max(80),
        instruction: z.string().trim().min(1).max(2000),
        ...TIMING,
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<Schedule>(`/organisations/${organisationId}/schedules`, { method: "POST", body, token: ctx.accessToken }),
    ),

  /** PATCH /organisations/:organisationId/schedules/:id: edits it, or pauses and resumes it. */
  update: protectedProcedure
    .input(
      z.object({
        ...ids,
        agentId: z.uuid().optional(),
        name: z.string().trim().min(1).max(80).optional(),
        instruction: z.string().trim().min(1).max(2000).optional(),
        ...TIMING,
        repeat: TIMING.repeat.optional(),
        timeZone: TIMING.timeZone.optional(),
        paused: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, id, ...body } }) =>
      backend<Schedule>(`/organisations/${organisationId}/schedules/${id}`, {
        method: "PATCH",
        body,
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /organisations/:organisationId/schedules/:id */
  remove: protectedProcedure
    .input(z.object(ids))
    .mutation(({ ctx, input }) =>
      backend<void>(`/organisations/${input.organisationId}/schedules/${input.id}`, {
        method: "DELETE",
        token: ctx.accessToken,
      }),
    ),

  /** POST /organisations/:organisationId/schedules/:id/run: runs it now. */
  runNow: protectedProcedure
    .input(z.object(ids))
    .mutation(({ ctx, input }) =>
      backend<ScheduleRun>(`/organisations/${input.organisationId}/schedules/${input.id}/run`, {
        method: "POST",
        body: {},
        token: ctx.accessToken,
      }),
    ),

  /** GET /organisations/:organisationId/schedules/:id/runs: its latest runs. */
  runs: protectedProcedure
    .input(z.object(ids))
    .query(({ ctx, input }) =>
      backend<ScheduleRun[]>(`/organisations/${input.organisationId}/schedules/${input.id}/runs`, {
        token: ctx.accessToken,
      }),
    ),
})
