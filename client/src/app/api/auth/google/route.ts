import { NextResponse, type NextRequest } from "next/server"

import { API_URL } from "@/server/session-cookies"
import { GOOGLE_COOKIE, GOOGLE_COOKIE_OPTIONS, encodeLogin, newGoogleLogin } from "@/server/google-sign-in"

/**
 * GET /api/auth/google?next=/path: off to Google's sign-in page. The desktop
 * app opens it in the browser with ?desktop=<challenge> (Google refuses
 * sign-in inside the app's window).
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const login = newGoogleLogin(params.get("next") ?? "/", params.get("desktop") ?? undefined)
  let url: string
  try {
    const res = await fetch(`${API_URL}/auth/google/start`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ state: login.state, codeChallenge: login.challenge }),
      cache: "no-store",
    })
    if (!res.ok) {
      const error = res.status === 503 ? "google_unavailable" : "google"
      return NextResponse.redirect(new URL(`/signin?error=${error}`, request.url))
    }
    url = ((await res.json()) as { url: string }).url
  } catch {
    return NextResponse.redirect(new URL("/signin?error=google_unavailable", request.url))
  }
  const response = NextResponse.redirect(url)
  response.cookies.set(GOOGLE_COOKIE, encodeLogin(login), GOOGLE_COOKIE_OPTIONS)
  return response
}
