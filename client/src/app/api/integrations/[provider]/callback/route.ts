import { NextResponse, type NextRequest } from "next/server"

import { API_URL } from "@/server/session-cookies"

/** Providers that send the user back here after connecting (the backend's *-oauth.ts). */
const PROVIDERS = new Set(["google", "github", "linear"])

/**
 * GET /api/integrations/:provider/callback?code&state: a provider sending the
 * user back after connecting an app. The providers know this web app's
 * address (like "Sign in with Google"), so the code arrives here and goes on
 * to the API's callback, whose redirect (back to the app, or on to GitHub to
 * choose repositories) the browser follows.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/integrations/[provider]/callback">) {
  const { provider } = await params
  const failed = (message: string) => {
    const back = new URL("/apps", request.url)
    back.searchParams.set("connect_error", message)
    return NextResponse.redirect(back)
  }
  if (!PROVIDERS.has(provider)) return failed("That app can't be connected this way.")

  let res: Response
  try {
    res = await fetch(`${API_URL}/integrations/${provider}/callback${request.nextUrl.search}`, {
      redirect: "manual",
      cache: "no-store",
    })
  } catch {
    return failed("Can't reach Makbots right now. Try connecting again in a moment.")
  }
  const location = res.headers.get("location")
  if (res.status < 300 || res.status >= 400 || !location) return failed("That didn't finish connecting. Try again.")
  const response = NextResponse.redirect(new URL(location, request.url))
  // The address carried a one-time code.
  response.headers.set("cache-control", "no-store")
  return response
}
