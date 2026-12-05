# Data layer: tRPC + TanStack Query

The browser never calls the NestJS API directly. It calls tRPC procedures at
`/api/trpc`, which run on the Next.js server and call the API with
`backend()` (`src/server/backend.ts`). Types flow end to end: change a
procedure and every caller is type-checked.

```
client component ──useSuspenseQuery──▶ /api/trpc ──▶ procedure ──backend()──▶ NestJS (API_URL)
server component ──prefetch──────────▶ procedure (no HTTP hop) ──backend()──▶ NestJS
```

| File | What it is |
|---|---|
| `init.ts` | Context, superjson, error shape (`zodError` for forms), `baseProcedure`, `protectedProcedure` |
| `routers/auth.ts` | register, login, logout (set/clear the session cookies), me |
| `routers/organisations.ts` | list, create |
| `routers/_app.ts` | The root router. Add one router per feature and merge it here |
| `query-client.ts` | QueryClient defaults: 30s stale time, no retries on 4xx, pending queries dehydrated |
| `client.tsx` | `TRPCReactProvider` (mounted in `app/layout.tsx`) and `useTRPC()` |
| `server.tsx` | Server-only: `trpc`, `prefetch`, `<Prefetch>`, `<HydrateClient>`, `caller` |
| `../server/backend.ts` | Fetch to NestJS (`token` = the user's access token); HTTP errors → tRPC codes |
| `../server/session-cookies.ts` | Session cookie names and options (httpOnly) |
| `../proxy.ts` | Refreshes expired access tokens; sends signed-out visitors to /signin |
| `../components/query-boundary.tsx` | `<QueryBoundary>`: Suspense + error boundary with "Try again" |

## Add a procedure

```ts
// src/trpc/routers/agents.ts
import { z } from "zod"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"
import { backend } from "@/server/backend"
import type { Agent } from "@/lib/api/types"

export const agentsRouter = createTRPCRouter({
  list: protectedProcedure
    .input(z.object({ organisationId: z.uuid() }))
    .query(({ ctx, input }) =>
      backend<Agent[]>(`/organisations/${input.organisationId}/agents`, { token: ctx.accessToken }),
    ),

  update: protectedProcedure
    .input(z.object({ organisationId: z.uuid(), agentId: z.uuid(), memory: z.string().max(50_000) }))
    .mutation(({ ctx, input: { organisationId, agentId, ...body } }) =>
      backend<Agent>(`/organisations/${organisationId}/agents/${agentId}`, {
        method: "PATCH",
        body,
        token: ctx.accessToken,
      }),
    ),
})

// routers/_app.ts:  agents: agentsRouter,
```

## Load data: prefetch on the server, suspend on the client

```tsx
// Server component (page or section)
import { Suspense } from "react"
import { Prefetch, trpc } from "@/trpc/server"

export default function AgentsPage() {
  return (
    <Suspense fallback={<AgentsSkeleton />}>
      <Prefetch queries={[trpc.agents.list.queryOptions({ organisationId })]}>
        <QueryBoundary fallback={<AgentsSkeleton />}>
          <AgentList organisationId={organisationId} />
        </QueryBoundary>
      </Prefetch>
    </Suspense>
  )
}
```

```tsx
// Client component
"use client"
import { useSuspenseQuery } from "@tanstack/react-query"
import { useTRPC } from "@/trpc/client"

export function AgentList({ organisationId }: { organisationId: string }) {
  const trpc = useTRPC()
  const { data: agents } = useSuspenseQuery(trpc.agents.list.queryOptions({ organisationId }))
  return agents.map((agent) => <AgentRow key={agent.id} agent={agent} />)
}
```

The server starts the query without waiting; the HTML streams, and the
client component reads the same result (no second request). Rules:

- **`<Prefetch>` must be under a `<Suspense>`** (or a `loading.tsx`). With
  Cache Components, per-request data can't be prerendered; `<Prefetch>` calls
  `connection()` to mark its part as per request.
- **Prefetch every query a page reads.** A query the server didn't prefetch is
  fetched during server rendering of the client component instead; if it fails
  there, React falls back to client rendering for that section.
- **Pass the same input** on both sides, or the client won't find the prefetched data.

## Change data: mutations

```tsx
const trpc = useTRPC()
const queryClient = useQueryClient()
const update = useMutation(
  trpc.agents.update.mutationOptions({
    onSuccess: (agent) => {
      queryClient.setQueryData(trpc.agents.byId.queryKey({ agentId: agent.id }), agent)
      return queryClient.invalidateQueries(trpc.agents.list.queryFilter())
    },
  }),
)
update.mutate({ organisationId, agentId, memory })
```

Invalidate with `trpc.x.queryFilter(input?)` (one procedure) or
`trpc.agents.pathFilter()` (a whole router). Field errors from validation are
on `error.data.zodError.fieldErrors`.

## Errors

API errors keep their meaning: a NestJS 404 becomes `NOT_FOUND`, 401
`UNAUTHORIZED`, 409 `CONFLICT` and so on, with the API's message. 4xx errors
are not retried; network and 5xx errors are retried twice. `<QueryBoundary>`
shows them with a "Try again" that re-runs the failed queries.

## Auth

- **Every endpoint that needs a signed-in user is a `protectedProcedure`.** It
  answers `UNAUTHORIZED` without a session and puts the access token on
  `ctx.accessToken`; pass it as `backend(path, { token: ctx.accessToken })`.
  Public endpoints (register, login, logout, health) use `baseProcedure`.
- **The session is two httpOnly cookies** set by `auth.register` / `auth.login`
  and cleared by `auth.logout` (`useSignOut()` on the client). JavaScript never
  sees the tokens.
- **`src/proxy.ts` refreshes** an expired access token before the request
  reaches a page or procedure (one refresh shared by simultaneous requests:
  refresh tokens are single use), and redirects signed-out visitors to
  `/signin?next=…`. Never refresh from a server component: it can't save the
  new cookies, and reusing the old refresh token signs the user out.

## Config

`API_URL` (server only, default `http://localhost:3000`): see `.env.example`.
