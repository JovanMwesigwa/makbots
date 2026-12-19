import { ImageResponse } from "next/og"
import { cookies } from "next/headers"

import type { Receipt } from "@/lib/api/types"
import { imageFonts } from "@/server/image-fonts"
import { ACCESS_TOKEN_COOKIE, API_URL } from "@/server/session-cookies"
import { slipImage } from "@/server/slip-image"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * An ended session's receipt as a till slip PNG, downloaded by its owner:
 * GET /api/receipts/:sessionId?organisationId=…, signed in.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/receipts/[sessionId]">) {
  const { sessionId } = await params
  const organisationId = new URL(request.url).searchParams.get("organisationId") ?? ""
  if (!UUID.test(sessionId) || !UUID.test(organisationId)) return new Response("Not found", { status: 404 })

  const token = (await cookies()).get(ACCESS_TOKEN_COOKIE)?.value
  if (!token) return new Response("Sign in to continue.", { status: 401 })

  const response = await fetch(`${API_URL}/organisations/${organisationId}/trading-sessions/${sessionId}/receipt`, {
    headers: { accept: "application/json", authorization: `Bearer ${token}` },
    cache: "no-store",
  })
  if (!response.ok) return new Response("The receipt couldn't be made.", { status: response.status })

  const slip = slipImage((await response.json()) as Receipt)
  const image = new ImageResponse(slip.element, { ...slip.size, fonts: await imageFonts })
  const headers = new Headers(image.headers)
  headers.set("cache-control", "no-store")
  headers.set("content-disposition", `attachment; filename="makbots-receipt-${sessionId.slice(0, 8)}.png"`)
  return new Response(image.body, { status: 200, headers })
}
