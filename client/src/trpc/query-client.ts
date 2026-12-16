import { defaultShouldDehydrateQuery, QueryClient } from "@tanstack/react-query"
import { TRPCClientError } from "@trpc/client"
import superjson from "superjson"

/**
 * Retry only what a retry can fix: network and server errors (5xx), at most
 * twice. A 4xx (bad input, signed out, forbidden, not found, conflict) fails
 * at once, so the error boundary shows it immediately.
 */
function shouldRetry(failureCount: number, error: unknown): boolean {
  const status = error instanceof TRPCClientError ? (error.data as { httpStatus?: number } | undefined)?.httpStatus : undefined
  if (status !== undefined && status >= 400 && status < 500) return false
  return failureCount < 2
}

/**
 * One QueryClient per request on the server, one for the browser
 * (see trpc/server.tsx and trpc/client.tsx).
 */
export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // With SSR, don't refetch immediately on the client after hydration.
        staleTime: 30 * 1000,
        // Kept for the session once loaded, unused or not: coming back to
        // a page shows it at once (refreshed behind it when stale) instead
        // of loading again.
        gcTime: 24 * 60 * 60 * 1000,
        retry: shouldRetry,
      },
      mutations: {
        // Mutations aren't safe to repeat blindly; the UI decides.
        retry: false,
      },
      dehydrate: {
        serializeData: superjson.serialize,
        // Also send queries that are still running: a server component can
        // start a prefetch without awaiting it, and the client component
        // suspends on the same promise (streamed by React).
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
        // Next.js reads the error digest to detect dynamic rendering; keep it.
        shouldRedactErrors: () => false,
      },
      hydrate: {
        deserializeData: superjson.deserialize,
      },
    },
  })
}
