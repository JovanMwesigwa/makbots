import { NextResponse, type NextRequest } from "next/server"

import { API_URL, sessionCookies, type Tokens } from "@/server/session-cookies"
import {
  GOOGLE_COOKIE,
  GOOGLE_COOKIE_OPTIONS,
  decodeLogin,
  sameState,
  type GoogleError,
} from "@/server/google-sign-in"

/**
 * GET /api/auth/google/callback?code&state: Google sends the user back here.
 * Checks `state` against this browser's cookie, has the backend redeem the
 * code (with the PKCE verifier), then starts the session like a sign-in;
 * for the desktop app, hands the sign-in over to it instead (/desktop-signin).
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const login = decodeLogin(request.cookies.get(GOOGLE_COOKIE)?.value)
  const to = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.url))
    response.cookies.set(GOOGLE_COOKIE, "", { ...GOOGLE_COOKIE_OPTIONS, maxAge: 0 })
    return response
  }
  const failed = (error: GoogleError) => to(`/signin?error=${error}`)

  // The user backed out on Google's page: just back to sign-in.
  if (params.get("error") === "access_denied") return to("/signin")
  const code = params.get("code")
  if (!login || !code || !sameState(login.state, params.get("state"))) return failed("google")

  let res: Response
  try {
    res = await fetch(`${API_URL}/auth/google`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code, codeVerifier: login.verifier, desktopChallenge: login.desktop }),
      cache: "no-store",
    })
  } catch {
    return failed("google_unavailable")
  }
  if (!res.ok) {
    if (res.status === 409) return failed("google_linked")
    if (res.status === 503) return failed("google_unavailable")
    const { message } = (await res.json().catch(() => ({}))) as { message?: unknown }
    return failed(typeof message === "string" && message.includes("verified") ? "google_unverified" : "google")
  }

  // For the desktop app: a one-time code for it to pick up, not a session here.
  if (login.desktop) {
    const { handoff } = (await res.json()) as { handoff: string }
    return to(`/desktop-signin?code=${encodeURIComponent(handoff)}`)
  }

  const { accessToken, refreshToken, expiresIn } = (await res.json()) as Tokens
  const tokens: Tokens = { accessToken, refreshToken, expiresIn }
  // New accounts land in setup; the app's pages send them there.
  const response = to(login.next)
  for (const [name, value, options] of sessionCookies(tokens)) response.cookies.set(name, value, options)
  return response
}
