import posthog from "posthog-js"

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim()

let lastPath = window.location.pathname

// This posthog-js version only records the first page load, so in-app navigations are recorded here.
export function onRouterTransitionStart(url: string) {
  const next = new URL(url, window.location.origin)
  if (!token || next.pathname === lastPath) return
  lastPath = next.pathname
  posthog.capture("$pageview", { $current_url: next.href, $pathname: next.pathname })
}

if (token) {
  posthog.init(token, {
    api_host: "/ingest",
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.includes("eu.") ? "https://eu.posthog.com" : "https://us.posthog.com",
    debug: process.env.NODE_ENV === "development",
  })
  // This posthog-js version has no option for capturing uncaught errors.
  window.addEventListener("error", ({ error }) => {
    if (error instanceof Error) posthog.captureException(error)
  })
  window.addEventListener("unhandledrejection", ({ reason }) => {
    if (reason instanceof Error) posthog.captureException(reason)
  })
} else if (process.env.NODE_ENV === "development") {
  console.error(
    "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
  )
}
