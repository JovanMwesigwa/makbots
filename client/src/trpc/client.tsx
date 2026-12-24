"use client"
// "use client" lets the provider be mounted from a server component (the root layout).

import type { QueryClient } from "@tanstack/react-query"
import { QueryClientProvider } from "@tanstack/react-query"
import { createTRPCClient, httpBatchLink, loggerLink } from "@trpc/client"
import { createTRPCContext } from "@trpc/tanstack-react-query"
import posthog from "posthog-js"
import * as React from "react"
import superjson from "superjson"

import { makeQueryClient } from "@/trpc/query-client"
import type { AppRouter } from "@/trpc/routers/_app"

/** `useTRPC()` in client components: `useSuspenseQuery(trpc.x.queryOptions())`. */
export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>()

let browserQueryClient: QueryClient | undefined

function getQueryClient() {
  if (typeof window === "undefined") {
    // Server (SSR of client components): always a new client, never shared between requests.
    return makeQueryClient()
  }
  // Browser: one client for the app's lifetime. Not useState: React may
  // throw away state if the first render suspends without a boundary above.
  browserQueryClient ??= makeQueryClient()
  return browserQueryClient
}

function getUrl() {
  const base = typeof window !== "undefined" ? "" : `http://localhost:${process.env.PORT ?? 3001}`
  return `${base}/api/trpc`
}

/** The browser's PostHog ids, for server events. Empty on the server and when PostHog isn't configured. */
function getPostHogHeaders(): Record<string, string> {
  const distinctId = typeof window !== "undefined" && posthog.get_distinct_id()
  if (!distinctId) return {}
  return { "x-posthog-distinct-id": distinctId, "x-posthog-session-id": posthog.get_session_id() }
}

export function TRPCReactProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const queryClient = getQueryClient()
  const [trpcClient] = React.useState(() =>
    createTRPCClient<AppRouter>({
      links: [
        loggerLink({
          // Log every call in development, and failed calls everywhere.
          enabled: (op) =>
            process.env.NODE_ENV === "development" || (op.direction === "down" && op.result instanceof Error),
        }),
        httpBatchLink({ url: getUrl(), transformer: superjson, headers: getPostHogHeaders }),
      ],
    }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  )
}
