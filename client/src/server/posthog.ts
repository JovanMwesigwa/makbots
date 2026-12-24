import "server-only"

import { PostHog } from "posthog-node"

let client: PostHog | null = null
let warned = false

/**
 * The server's PostHog client, or null when PostHog isn't configured. Requests
 * are short lived (a Cloudflare Worker), so after capturing,
 * `await posthog.flush().catch(() => {})` before returning.
 */
export function getPostHogClient(): PostHog | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim()
  if (!token) {
    if (!warned && process.env.NODE_ENV !== "production") {
      warned = true
      console.warn(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
      )
    }
    return null
  }

  client ??= new PostHog(token, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || undefined,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2000,
    fetchRetryCount: 0,
    enableExceptionAutocapture: true,
  })
  return client
}

/**
 * Sends an error the server didn't handle, tied to the browser's PostHog person
 * and session when the request carries the tracing headers. Never rejects.
 */
export async function captureServerException(
  error: unknown,
  headers: Record<string, string | string[] | undefined>,
  properties: Record<string, string>,
): Promise<void> {
  const distinctId = headers["x-posthog-distinct-id"]
  const sessionId = headers["x-posthog-session-id"]

  await getPostHogClient()
    ?.captureExceptionImmediate(error, {
      distinctId: typeof distinctId === "string" ? distinctId : undefined,
      properties: { ...properties, ...(typeof sessionId === "string" && { $session_id: sessionId }) },
    })
    .catch(() => {})
}
