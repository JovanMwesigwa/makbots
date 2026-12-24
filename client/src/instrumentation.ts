import type { Instrumentation } from "next"

// posthog-node is imported only on the Node.js runtime: it listens for process events.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getPostHogClient } = await import("@/server/posthog")
    getPostHogClient()
  }
}

/** Errors thrown by Server Components, Route Handlers, Server Actions and the proxy. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureServerException } = await import("@/server/posthog")
    // The route's file path, not the request's: query strings can carry codes and emails.
    await captureServerException(error, request.headers, {
      route_path: context.routePath,
      route_type: context.routeType,
      method: request.method,
    })
  }
}
