import { NextResponse, type NextRequest } from "next/server"

import {
  DESKTOP_COOKIE,
  DESKTOP_COOKIE_OPTIONS,
  DESKTOP_UI_COOKIE,
  DESKTOP_UI_COOKIE_OPTIONS,
} from "@/server/desktop"

/** GET /api/desktop/start: the desktop app's first page. Marks its window as the app's, then into makbots. */
export function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/", request.url))
  response.cookies.set(DESKTOP_COOKIE, "1", DESKTOP_COOKIE_OPTIONS)
  response.cookies.set(DESKTOP_UI_COOKIE, "1", DESKTOP_UI_COOKIE_OPTIONS)
  return response
}
