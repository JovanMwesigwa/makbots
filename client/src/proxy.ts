import { NextResponse, type NextRequest } from "next/server"

import {
  ACCESS_TOKEN_COOKIE,
  API_URL,
  REFRESH_TOKEN_COOKIE,
  sessionCookies,
  type Tokens,
} from "@/server/session-cookies"

/** Pages anyone may see. Everything else needs a session. */
const PUBLIC_PAGES = new Set(["/signin", "/signup", "/login", "/desktop-signin", "/desktop-return", "/privacy", "/terms", "/landing"])
/** Signed-in users are sent past these. */
const SIGNED_OUT_ONLY = new Set(["/signin", "/signup", "/login"])
const HOME = "/"
/** Set in the desktop app's window (src/server/desktop.ts). */
const DESKTOP_COOKIE = "makbots_desktop"
/** Its readable twin (src/server/desktop.ts), added to windows marked before it existed. */
const DESKTOP_UI_COOKIE = "makbots_desktop_ui"

/**
 * Refresh tokens are single use: spending one twice signs the user out
 * everywhere (the backend treats it as theft). A page load fires several
 * requests at once (document, link prefetches, /api/trpc), so requests that
 * arrive with the same refresh token share one refresh, and its result is
 * reused for a few seconds. (Per server process; fine for one Node server.)
 */
const refreshing = new Map<string, Promise<Refreshed>>()

/**
 * New tokens; "rejected" when the backend refuses the refresh token (it's
 * spent, revoked or expired: the session is over); "unreachable" when the
 * backend is down or erroring (a deploy, an outage), which says nothing about
 * the session, so it's kept and the next request tries again.
 */
type Refreshed = Tokens | "rejected" | "unreachable"

function refresh(refreshToken: string): Promise<Refreshed> {
  let pending = refreshing.get(refreshToken)
  if (!pending) {
    pending = fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
      cache: "no-store",
    })
      .then(async (res): Promise<Refreshed> => {
        if (res.ok) return (await res.json()) as Tokens
        return res.status >= 400 && res.status < 500 ? "rejected" : "unreachable"
      })
      .catch((): Refreshed => "unreachable")
    refreshing.set(refreshToken, pending)
    setTimeout(() => refreshing.delete(refreshToken), 10_000)
  }
  return pending
}

/**
 * Runs before every page, /api/trpc and /api/receipts request:
 * 1. Access token expired (its cookie is gone) but a refresh token is there:
 *    swap it for a new pair, put the new cookies on the browser AND on this
 *    request, so the page and tRPC see them straight away.
 * 2. Guard pages: signed out → /signin (back to where you were after);
 *    signed in on /signin or /signup → into the app.
 */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname

  // PostHog's reverse proxy (next.config.ts): no session needed, and our cookies must not be forwarded.
  if (path.startsWith("/ingest/")) {
    const headers = new Headers(request.headers)
    headers.delete("cookie")
    return NextResponse.next({ request: { headers } })
  }

  let accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value

  let tokens: Tokens | null = null
  let refreshFailed = false
  // Backend down while refreshing: keep the session and let the page load (it
  // shows the backend can't be reached) rather than signing the user out.
  let unreachable = false
  if (!accessToken && refreshToken) {
    const refreshed = await refresh(refreshToken)
    if (refreshed === "unreachable") {
      unreachable = true
    } else if (refreshed === "rejected") {
      refreshFailed = true
      request.cookies.delete(REFRESH_TOKEN_COOKIE)
    } else {
      tokens = refreshed
      accessToken = tokens.accessToken
      for (const [name, value] of sessionCookies(tokens)) request.cookies.set(name, value)
    }
  }

  const signedIn = Boolean(accessToken) || unreachable
  let response: NextResponse
  if (path.startsWith("/api/")) {
    response = NextResponse.next({ request }) // procedures decide; protectedProcedure answers 401
  } else if (!signedIn && path === "/" && request.cookies.get(DESKTOP_COOKIE)?.value !== "1") {
    // Visitors get the front page at / (the desktop app goes on to sign in).
    response = NextResponse.rewrite(new URL("/landing", request.url), { request })
  } else if (!signedIn && !PUBLIC_PAGES.has(path)) {
    const signIn = new URL("/signin", request.url)
    if (path !== "/") signIn.searchParams.set("next", path + request.nextUrl.search)
    response = NextResponse.redirect(signIn)
  } else if (accessToken && SIGNED_OUT_ONLY.has(path)) {
    response = NextResponse.redirect(new URL(HOME, request.url))
  } else {
    response = NextResponse.next({ request })
  }

  // The desktop app's window, marked before the readable cookie existed: add it.
  if (request.cookies.get(DESKTOP_COOKIE)?.value === "1" && request.cookies.get(DESKTOP_UI_COOKIE)?.value !== "1")
    response.cookies.set(DESKTOP_UI_COOKIE, "1", {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 365 * 24 * 60 * 60,
    })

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
    // A session's receipt image, signed in (so an expired access token is refreshed first).
    "/api/receipts/:path*",
    // PostHog's reverse proxy, including its .js files, so cookies are stripped from all of it.
    "/ingest/:path*",
    // Pages: not other /api routes, Next's assets, files in /public (paths ending in .ext), or
    // the link-preview images (opengraph-image.tsx): sites fetch those signed out.
    "/((?!api/|_next/static|_next/image|favicon\\.ico|opengraph-image|twitter-image|.*\\.[a-zA-Z0-9]+$).*)",
  ],
}
