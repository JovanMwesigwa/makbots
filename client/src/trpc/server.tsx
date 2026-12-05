import "server-only"

import { dehydrate, HydrationBoundary, noop } from "@tanstack/react-query"
import { createTRPCOptionsProxy, type TRPCQueryOptions } from "@trpc/tanstack-react-query"
import { connection } from "next/server"
import { cache } from "react"

import { createTRPCContext } from "@/trpc/init"
import { makeQueryClient } from "@/trpc/query-client"
import { appRouter } from "@/trpc/routers/_app"

/** One QueryClient per request (React `cache`), shared by everything below. */
export const getQueryClient = cache(makeQueryClient)

/**
 * `trpc.x.queryOptions()` for server components. It calls the router
 * directly (no HTTP hop) and fills this request's QueryClient.
 */
export const trpc = createTRPCOptionsProxy({
  ctx: createTRPCContext,
  router: appRouter,
  queryClient: getQueryClient,
})

/**
 * Starts a query on the server without waiting for it. The pending query is
 * streamed to the client and the client component's useSuspenseQuery picks
 * it up. Use it inside <Prefetch> (below), or after `await connection()` in
 * an async component under a <Suspense>.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function prefetch<T extends ReturnType<TRPCQueryOptions<any>>>(queryOptions: T) {
  const queryClient = getQueryClient()
  if (queryOptions.queryKey[1]?.type === "infinite") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    void queryClient.prefetchInfiniteQuery(queryOptions as any).catch(noop)
  } else {
    void queryClient.prefetchQuery(queryOptions).catch(noop)
  }
}

/** Sends this request's prefetched queries to the client components inside. */
export function HydrateClient({ children }: { children: React.ReactNode }) {
  return <HydrationBoundary state={dehydrate(getQueryClient())}>{children}</HydrationBoundary>
}

/**
 * The usual way to load data for a page or section: prefetch on the server,
 * stream it, read it with useSuspenseQuery in client components.
 *
 *   <Suspense fallback={<Skeleton />}>
 *     <Prefetch queries={[trpc.agents.list.queryOptions()]}>
 *       <AgentList />            // useSuspenseQuery(trpc.agents.list.queryOptions())
 *     </Prefetch>
 *   </Suspense>
 *
 * It must sit under a <Suspense> (or a loading.tsx): with Cache Components,
 * per-request data can't be prerendered, so `connection()` marks this part
 * as rendered per request.
 */
export async function Prefetch({
  queries,
  children,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  queries: ReturnType<TRPCQueryOptions<any>>[]
  children: React.ReactNode
}) {
  await connection()
  for (const query of queries) prefetch(query)
  return <HydrateClient>{children}</HydrateClient>
}

/**
 * Call a procedure from server code and use the result directly (it does
 * not go into the query cache, so client components won't see it).
 */
export const caller = appRouter.createCaller(createTRPCContext)
