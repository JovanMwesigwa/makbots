import { fetchRequestHandler } from "@trpc/server/adapters/fetch"
import { after } from "next/server"

import { captureServerException } from "@/server/posthog"
import { logToPostHog } from "@/server/posthog-logs"
import { createTRPCContext } from "@/trpc/init"
import { appRouter } from "@/trpc/routers/_app"

/** The browser's only API: /api/trpc/<procedure>. Procedures call the NestJS API. */
function handler(req: Request) {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    createContext: createTRPCContext,
    // tRPC turns errors into responses, so they never reach instrumentation.ts.
    onError: ({ path, error }) => {
      if (process.env.NODE_ENV === "development") {
        console.error(`tRPC failed on ${path ?? "<no path>"}: ${error.message}`)
      }
      // Only the unexpected ones: the rest (signed out, not found, bad input) are answers.
      if (error.code === "INTERNAL_SERVER_ERROR") {
        const distinctId = req.headers.get("x-posthog-distinct-id")
        const sessionId = req.headers.get("x-posthog-session-id")
        logToPostHog("error", "tRPC procedure failed", {
          trpc_procedure: path ?? "unknown",
          ...(distinctId && { posthogDistinctId: distinctId }),
          ...(sessionId && { sessionId }),
        })
        // `after` keeps the Worker alive for the send without delaying the response.
        after(
          captureServerException(error, Object.fromEntries(req.headers), {
            trpc_procedure: path ?? "unknown",
          }),
        )
      }
    },
  })
}

export { handler as GET, handler as POST }
