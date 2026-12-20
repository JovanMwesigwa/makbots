import { cookies } from "next/headers"
import { z } from "zod"

import { ONBOARDING_STEPS, type PublicUser } from "@/lib/api/types"
import { backend } from "@/server/backend"
import {
  ACCESS_TOKEN_COOKIE,
  ACTIVE_ORGANISATION_COOKIE,
  REFRESH_TOKEN_COOKIE,
  sessionCookies,
  type Tokens,
} from "@/server/session-cookies"
import { baseProcedure, createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** Same rules as the backend's register/login DTOs. */
const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter an email address like you@company.com.")),
  password: z.string().min(1, "Enter your password.").max(4096),
})
const newCredentials = credentials.extend({
  password: z.string().min(8, "Use at least 8 characters.").max(256, "Keep it under 256 characters."),
})

/** Store a fresh token pair in the session cookies (route handler: cookies are writable). */
async function startSession(tokens: Tokens) {
  const jar = await cookies()
  for (const [name, value, options] of sessionCookies(tokens)) jar.set(name, value, options)
}

/** POST /auth/register, /auth/login, /auth/logout, /auth/desktop/handoff; GET, PATCH and DELETE /auth/me. */
export const authRouter = createTRPCRouter({
  /** Creates the account (with a default organisation and its agents) and signs it in. */
  register: baseProcedure.input(newCredentials).mutation(async ({ input }) => {
    const { user, ...tokens } = await backend<{ user: PublicUser } & Tokens>("/auth/register", {
      method: "POST",
      body: input,
    })
    await startSession(tokens)
    return { user }
  }),

  /** Signs in; `hasOrganisation` is false only for accounts left without one (→ onboarding). */
  login: baseProcedure.input(credentials).mutation(async ({ input }) => {
    const { user, ...tokens } = await backend<{ user: PublicUser } & Tokens>("/auth/login", {
      method: "POST",
      body: input,
    })
    await startSession(tokens)
    const organisations = await backend<unknown[]>("/organisations", { token: tokens.accessToken })
    return { user, hasOrganisation: organisations.length > 0 }
  }),

  /** Revokes this device's refresh token and clears the cookies. Always succeeds. */
  logout: baseProcedure.mutation(async () => {
    const jar = await cookies()
    const refreshToken = jar.get(REFRESH_TOKEN_COOKIE)?.value
    if (refreshToken) {
      await backend("/auth/logout", { method: "POST", body: { refreshToken } }).catch(() => undefined)
    }
    jar.delete(ACCESS_TOKEN_COOKIE)
    jar.delete(REFRESH_TOKEN_COOKIE)
    jar.delete(ACTIVE_ORGANISATION_COOKIE)
    return { ok: true as const }
  }),

  /**
   * A one-time code that signs the desktop app in to this account (the
   * browser hands it over on /desktop-signin). `challenge` is SHA-256 of a
   * secret only the app has.
   */
  desktopHandoff: protectedProcedure
    .input(z.object({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }))
    .mutation(({ ctx, input }) =>
      backend<{ code: string }>("/auth/desktop/handoff", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** The signed-in user. */
  me: protectedProcedure.query(({ ctx }) => backend<PublicUser>("/auth/me", { token: ctx.accessToken })),

  /** Changes the user's name, email (a new email isn't verified yet) or setup step. null clears the name. */
  updateMe: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(100, "Keep it under 100 characters.").nullable().optional(),
        email: z.string().trim().toLowerCase().pipe(z.email("Enter an email address like you@company.com.")).optional(),
        /** The setup step the user is on; null when they're through. */
        onboarding: z.enum(ONBOARDING_STEPS).nullable().optional(),
        /** Chats pinned to the top of the sidebar, most recent first. */
        pinnedChats: z.array(z.uuid()).max(50, "Pin at most 50 chats.").optional(),
        /** The sidebar's other chats, in the order the user dragged them to. */
        chatOrder: z.array(z.uuid()).max(200).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<PublicUser>("/auth/me", { method: "PATCH", body: input, token: ctx.accessToken }),
    ),

  /** Deletes the account (the password confirms it, when it has one), then clears this device's session. */
  deleteMe: protectedProcedure
    .input(z.object({ password: z.string().min(1, "Enter your password.").max(4096).optional() }))
    .mutation(async ({ ctx, input }) => {
      await backend("/auth/me", { method: "DELETE", body: input, token: ctx.accessToken })
      const jar = await cookies()
      jar.delete(ACCESS_TOKEN_COOKIE)
      jar.delete(REFRESH_TOKEN_COOKIE)
      jar.delete(ACTIVE_ORGANISATION_COOKIE)
      return { ok: true as const }
    }),
})
