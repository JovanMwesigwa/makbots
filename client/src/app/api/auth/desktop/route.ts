import { NextResponse, type NextRequest } from "next/server"

import { API_URL, sessionCookies, type Tokens } from "@/server/session-cookies"

/**
 * GET /api/auth/desktop?code&verifier: the desktop app finishing a sign-in
 * (or sign-up) done in the browser. The app opens this in its own window with the
 * one-time code the browser handed it and the secret only it has; the
 * session cookies then land in the app.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const failed = () => NextResponse.redirect(new URL("/signin?error=desktop", request.url))
  const code = params.get("code")
  const verifier = params.get("verifier")
  if (!code || !verifier) return failed()

  let res: Response
  try {
    res = await fetch(`${API_URL}/auth/desktop`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code, verifier }),
      cache: "no-store",
    })
  } catch {
    return NextResponse.redirect(new URL("/signin?error=desktop_unavailable", request.url))
  }
  if (!res.ok) return failed()

  const { accessToken, refreshToken, expiresIn } = (await res.json()) as Tokens
  const response = NextResponse.redirect(new URL("/", request.url))
  // Not cached anywhere: the address carries the code and secret.
  response.headers.set("cache-control", "no-store")
  for (const [name, value, options] of sessionCookies({ accessToken, refreshToken, expiresIn })) {
    response.cookies.set(name, value, options)
  }
  return response
}
