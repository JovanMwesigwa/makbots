import { NextResponse, type NextRequest } from "next/server"

import { DESKTOP_COOKIE, DESKTOP_COOKIE_OPTIONS, desktopMode } from "@/server/desktop"

/**
 * GET /api/desktop/continue?mode=: "Continue in browser". The desktop app
 * catches this link and opens the browser itself, so it only arrives here
 * when the page isn't in the app after all: forget that it was, and show
 * the normal form.
 */
export function GET(request: NextRequest) {
  const mode = desktopMode(request.nextUrl.searchParams.get("mode"))
  const response = NextResponse.redirect(new URL(`/${mode}`, request.url))
  response.cookies.set(DESKTOP_COOKIE, "", { ...DESKTOP_COOKIE_OPTIONS, maxAge: 0 })
  return response
}
