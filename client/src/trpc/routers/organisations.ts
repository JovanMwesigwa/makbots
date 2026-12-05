import { TRPCError } from "@trpc/server"
import { cookies } from "next/headers"
import { z } from "zod"

import type { Member, Organisation, OrganisationRole } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { ACTIVE_ORGANISATION_COOKIE, activeOrganisationCookie } from "@/server/session-cookies"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

async function makeActive(organisationId: string) {
  ;(await cookies()).set(ACTIVE_ORGANISATION_COOKIE, organisationId, activeOrganisationCookie())
}

const organisationId = z.object({ organisationId: z.uuid() })
const ROLE = z.enum(["ADMIN", "MEMBER"])
const url = z.url({ protocol: /^https?$/, error: "Use an http(s) address." }).max(2048)

/** GET, POST and PATCH /organisations, its members, and which one the dashboard shows. */
export const organisationsRouter = createTRPCRouter({
  /** The signed-in user's organisations, each with their role in it. */
  list: protectedProcedure.query(({ ctx }) =>
    backend<(Organisation & { role: OrganisationRole })[]>("/organisations", { token: ctx.accessToken }),
  ),

  /**
   * Creates an organisation (the creator becomes its ADMIN; it comes with the
   * 12 default agents) and makes it the active one.
   */
  create: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1, "Name your organisation.").max(200, "Keep it under 200 characters."),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const organisation = await backend<Organisation>("/organisations", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      })
      await makeActive(organisation.id)
      return organisation
    }),

  /** Makes one of the user's organisations the one the dashboard shows. */
  switch: protectedProcedure.input(z.object({ organisationId: z.uuid() })).mutation(async ({ ctx, input }) => {
    const organisations = await backend<Organisation[]>("/organisations", { token: ctx.accessToken })
    const organisation = organisations.find((o) => o.id === input.organisationId)
    if (!organisation) throw new TRPCError({ code: "NOT_FOUND", message: "You're not a member of that organisation." })
    await makeActive(organisation.id)
    return organisation
  }),

  /** Changes its details (admins). null clears an optional one. */
  update: protectedProcedure
    .input(
      organisationId.extend({
        name: z.string().trim().min(1, "Give the organisation a name.").max(200, "Keep it under 200 characters.").optional(),
        logoUrl: url.nullable().optional(),
        website: url.nullable().optional(),
        about: z.string().trim().max(10_000).nullable().optional(),
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<Organisation>(`/organisations/${organisationId}`, { method: "PATCH", body, token: ctx.accessToken }),
    ),

  /** Its members, oldest first. */
  members: protectedProcedure
    .input(organisationId)
    .query(({ ctx, input }) => backend<Member[]>(`/organisations/${input.organisationId}/members`, { token: ctx.accessToken })),

  /** Adds someone with an account, by email (admins). */
  addMember: protectedProcedure
    .input(
      organisationId.extend({
        email: z.string().trim().toLowerCase().pipe(z.email("Enter an email address like you@company.com.")),
        role: ROLE,
      }),
    )
    .mutation(({ ctx, input: { organisationId, ...body } }) =>
      backend<Member>(`/organisations/${organisationId}/members`, { method: "POST", body, token: ctx.accessToken }),
    ),

  /** Makes a member an admin, or not (admins; the last admin stays one). */
  changeRole: protectedProcedure
    .input(organisationId.extend({ userId: z.uuid(), role: ROLE }))
    .mutation(({ ctx, input }) =>
      backend<Member>(`/organisations/${input.organisationId}/members/${input.userId}`, {
        method: "PATCH",
        body: { role: input.role },
        token: ctx.accessToken,
      }),
    ),

  /** Removes a member (admins), or leaves (anyone, but not the last admin). */
  removeMember: protectedProcedure
    .input(organisationId.extend({ userId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await backend(`/organisations/${input.organisationId}/members/${input.userId}`, {
        method: "DELETE",
        token: ctx.accessToken,
      })
      return { ok: true as const }
    }),
})
