import { NextResponse, type NextRequest } from "next/server"

import { DESKTOP_RETURN_COOKIE, DESKTOP_RETURN_COOKIE_OPTIONS, browserDestination } from "@/server/desktop"

/**
 * GET /api/desktop/browser?to=<provider's sign-in page>: connecting an app
 * from the desktop app. The app opens this in the browser; it notes that
 * the connection is the app's (a cookie, for the callback) and goes on to
 * the provider. Only to the providers' own sign-in pages.
 */
export function GET(request: NextRequest) {
  const to = browserDestination(request.nextUrl.searchParams.get("to"))
  if (!to) return NextResponse.redirect(new URL("/apps", request.url))
  const response = NextResponse.redirect(to)
  response.cookies.set(DESKTOP_RETURN_COOKIE, "1", DESKTOP_RETURN_COOKIE_OPTIONS)
  return response
}
