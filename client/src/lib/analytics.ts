/**
 * Analytics for early access: PostHog (what people use, and what breaks),
 * on only when its key is set (in Vercel's environment):
 * NEXT_PUBLIC_POSTHOG_KEY, the project's public key ("phc_…"), and
 * NEXT_PUBLIC_POSTHOG_HOST, its region (https://us.i.posthog.com or
 * https://eu.i.posthog.com).
 *
 * Kept small on purpose: page views and clicks, people known by their
 * makbots id only (no email or name), nothing kept in cookies, and no
 * session recordings (chats, pasted API keys and wallet addresses stay out).
 * The app crashing is reported, with the error only. The privacy page says so.
 */
import posthog from "posthog-js"

export const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY
export const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com"


/** Starts PostHog in the browser (instrumentation-client.ts). */
export function startPosthog() {
  if (!POSTHOG_KEY || typeof window === "undefined") return
  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    // Page views on every navigation, the app's own included.
    capture_pageview: "history_change",
    capture_pageleave: true,
    // In the browser's storage, not cookies.
    persistence: "localStorage",
    // No recordings, and no text from the page with a click (a link in a chat says nothing of it).
    disable_session_recording: true,
    mask_all_text: true,
    // Only for people who are signed in or have been: no profiles for every visitor.
    person_profiles: "identified_only",
  })
}

/** Who's signed in: by makbots id, with their organisation as a group. */
export function identify(userId: string, organisation: { id: string; name: string }) {
  if (!POSTHOG_KEY) return
  if (posthog.get_distinct_id() !== userId) posthog.identify(userId)
  posthog.group("organisation", organisation.id, { name: organisation.name })
}

/** The app crashed (global-error.tsx): the error, to PostHog's error tracking. */
export function reportError(error: Error) {
  if (POSTHOG_KEY) posthog.captureException(error)
}

/** Signed out: the next person on this device starts fresh. */
export function forgetAnalytics() {
  if (POSTHOG_KEY) posthog.reset()
}
