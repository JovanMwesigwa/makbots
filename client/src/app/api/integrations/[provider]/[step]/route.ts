import { NextResponse, type NextRequest } from "next/server"

import { DESKTOP_RETURN_COOKIE, DESKTOP_RETURN_COOKIE_OPTIONS } from "@/server/desktop"
import { logToPostHog } from "@/server/posthog-logs"
import { API_URL } from "@/server/session-cookies"

/**
 * Where providers send the user back after connecting (the backend's
 * *-oauth.ts), and GitHub's Setup URL after choosing repositories.
 */
const STEPS = new Set(["google/callback", "github/callback", "github/installed", "linear/callback"])

/**
 * GET /api/integrations/:provider/callback?code&state (and
 * /github/installed): a provider sending the user back after connecting an
 * app. The providers know this web app's address (like "Sign in with
 * Google"), so it arrives here and goes on to the API's route, whose
 * redirect the browser follows: back to the app, or on to GitHub to choose
 * repositories. For the desktop app, "back to the app" is /desktop-return,
 * which hands the result to it.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/integrations/[provider]/[step]">) {
  const { provider, step } = await params
  const forDesktop = request.cookies.get(DESKTOP_RETURN_COOKIE)?.value === "1"
  const go = (to: URL, done: boolean) => {
    if (forDesktop && done) to = new URL(`/desktop-return?to=${encodeURIComponent(to.pathname + to.search)}`, request.url)
    const response = NextResponse.redirect(to)
    // The address carried a one-time code.
    response.headers.set("cache-control", "no-store")
    if (forDesktop && done) response.cookies.set(DESKTOP_RETURN_COOKIE, "", { ...DESKTOP_RETURN_COOKIE_OPTIONS, maxAge: 0 })
    return response
  }
  const failed = (message: string) => {
    const back = new URL("/apps", request.url)
    back.searchParams.set("connect_error", message)
    return go(back, true)
  }
  if (!STEPS.has(`${provider}/${step}`)) return failed("That app can't be connected this way.")

  let res: Response
  try {
    res = await fetch(`${API_URL}/integrations/${provider}/${step}${request.nextUrl.search}`, {
      redirect: "manual",
      cache: "no-store",
    })
  } catch {
    logToPostHog("error", "App connection callback could not reach the API", { provider, step })
    return failed("Can't reach Makbots right now. Try connecting again in a moment.")
  }
  const location = res.headers.get("location")
  if (res.status < 300 || res.status >= 400 || !location) {
    logToPostHog("warn", "App connection callback failed", { provider, step, status: res.status })
    return failed("That didn't finish connecting. Try again.")
  }
  logToPostHog("info", "App connection callback forwarded", { provider, step, status: res.status })
  const to = new URL(location, request.url)
  // Back on this site means done; elsewhere (GitHub's repository page) it carries on in the browser.
  return go(to, to.origin === request.nextUrl.origin)
}
