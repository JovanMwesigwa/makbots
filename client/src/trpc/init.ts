import { initTRPC, TRPCError } from "@trpc/server"
import { cache } from "react"
import superjson from "superjson"
import { z, ZodError } from "zod"

import { cookies } from "next/headers"

import { ACCESS_TOKEN_COOKIE } from "@/server/session-cookies"

/**
 * Per-request context, shared by the route handler and server components
 * (React `cache` gives one per request). Kept cheap: anything that needs
 * request data (cookies) reads it lazily in the procedure that uses it.
 */
export const createTRPCContext = cache(async () => {
  return {}
})

export type TRPCContext = Awaited<ReturnType<typeof createTRPCContext>>

// Don't export `t` itself: only the helpers below.
const t = initTRPC.context<TRPCContext>().create({
  // Dates, Maps etc. survive the trip (must match the client link and the
  // query client's (de)hydration).
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        // Field errors for forms when an input fails validation.
        zodError: error.cause instanceof ZodError ? z.flattenError(error.cause) : null,
      },
    }
  },
})

export const createTRPCRouter = t.router
export const createCallerFactory = t.createCallerFactory

/** Anyone may call it. */
export const baseProcedure = t.procedure

/**
 * For every endpoint that needs a signed-in user. Puts the access token on
 * ctx.accessToken: pass it to backend(path, { token: ctx.accessToken }).
 * (The proxy refreshes an expired token before the request gets here; the
 * API still checks the token itself.)
 */
export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  const accessToken = (await cookies()).get(ACCESS_TOKEN_COOKIE)?.value
  if (!accessToken) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in to continue." })
  }
  return next({ ctx: { ...ctx, accessToken } })
})
