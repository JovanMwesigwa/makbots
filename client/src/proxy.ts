import { NextResponse, type NextRequest } from "next/server"

import {
  ACCESS_TOKEN_COOKIE,
  API_URL,
  REFRESH_TOKEN_COOKIE,
  sessionCookies,
  type Tokens,
} from "@/server/session-cookies"

/** Pages anyone may see. Everything else needs a session. */
const PUBLIC_PAGES = new Set(["/signin", "/signup", "/login"])
/** Signed-in users are sent past these. */
const SIGNED_OUT_ONLY = new Set(["/signin", "/signup", "/login"])
const HOME = "/"

/**
 * Refresh tokens are single use: spending one twice signs the user out
 * everywhere (the backend treats it as theft). A page load fires several
 * requests at once (document, link prefetches, /api/trpc), so requests that
 * arrive with the same refresh token share one refresh, and its result is
 * reused for a few seconds. (Per server process; fine for one Node server.)
 */
const refreshing = new Map<string, Promise<Tokens | null>>()

function refresh(refreshToken: string): Promise<Tokens | null> {
  let pending = refreshing.get(refreshToken)
  if (!pending) {
    pending = fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
      cache: "no-store",
    })
      .then(async (res) => (res.ok ? ((await res.json()) as Tokens) : null))
      .catch(() => null)
    refreshing.set(refreshToken, pending)
    setTimeout(() => refreshing.delete(refreshToken), 10_000)
  }
  return pending
}

/**
 * Runs before every page and /api/trpc request:
 * 1. Access token expired (its cookie is gone) but a refresh token is there:
 *    swap it for a new pair, put the new cookies on the browser AND on this
 *    request, so the page and tRPC see them straight away.
 * 2. Guard pages: signed out → /signin (back to where you were after);
 *    signed in on /signin or /signup → into the app.
 */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  let accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value

  let tokens: Tokens | null = null
  let refreshFailed = false
  if (!accessToken && refreshToken) {
    tokens = await refresh(refreshToken)
    if (tokens) {
      accessToken = tokens.accessToken
      for (const [name, value] of sessionCookies(tokens)) request.cookies.set(name, value)
    } else {
      refreshFailed = true
      request.cookies.delete(REFRESH_TOKEN_COOKIE)
    }
  }

  const signedIn = Boolean(accessToken)
  let response: NextResponse
  if (path.startsWith("/api/")) {
    response = NextResponse.next({ request }) // procedures decide; protectedProcedure answers 401
  } else if (!signedIn && !PUBLIC_PAGES.has(path)) {
    const signIn = new URL("/signin", request.url)
    if (path !== "/") signIn.searchParams.set("next", path + request.nextUrl.search)
    response = NextResponse.redirect(signIn)
  } else if (signedIn && SIGNED_OUT_ONLY.has(path)) {
    response = NextResponse.redirect(new URL(HOME, request.url))
  } else {
    response = NextResponse.next({ request })
  }

  if (tokens) {
    for (const [name, value, options] of sessionCookies(tokens)) response.cookies.set(name, value, options)
  } else if (refreshFailed) {
    response.cookies.delete(REFRESH_TOKEN_COOKIE)
  }
  return response
}

export const config = {
  matcher: [
    // tRPC calls (their paths have dots, e.g. /api/trpc/auth.me, so list them explicitly).
    "/api/trpc/:path*",
    // Pages: not other /api routes, Next's assets, or files in /public (paths ending in .ext).
    "/((?!api/|_next/static|_next/image|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)",
  ],
}
