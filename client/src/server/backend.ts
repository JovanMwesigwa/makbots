import "server-only"

import { TRPCError, type TRPC_ERROR_CODE_KEY } from "@trpc/server"

import { API_URL } from "@/server/session-cookies"

export interface BackendRequest {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  /** The signed-in user's access token (ctx.accessToken in a protectedProcedure). */
  token?: string
  signal?: AbortSignal
}

/** HTTP status from the API → tRPC error code (which tRPC maps back to a status). */
function codeFor(status: number): TRPC_ERROR_CODE_KEY {
  switch (status) {
    case 400:
      return "BAD_REQUEST"
    case 401:
      return "UNAUTHORIZED"
    case 403:
      return "FORBIDDEN"
    case 404:
      return "NOT_FOUND"
    case 409:
      return "CONFLICT"
    case 422:
      return "UNPROCESSABLE_CONTENT"
    case 429:
      return "TOO_MANY_REQUESTS"
    default:
      return status >= 500 ? "BAD_GATEWAY" : "INTERNAL_SERVER_ERROR"
  }
}

/** Nest errors look like { message: string | string[], error, statusCode }. */
function messageFrom(data: unknown): string | undefined {
  if (!data || typeof data !== "object" || !("message" in data)) return undefined
  const { message } = data as { message: unknown }
  if (Array.isArray(message)) return message.join(". ")
  return typeof message === "string" ? message : undefined
}

/**
 * Calls the NestJS API and returns its JSON. Every tRPC procedure goes
 * through here, so errors are uniform: an API 404 becomes a tRPC NOT_FOUND
 * with the API's message, an unreachable API a BAD_GATEWAY.
 */
export async function backend<T>(path: string, request: BackendRequest = {}): Promise<T> {
  const { method = "GET", body, token, signal } = request
  const headers = new Headers({ accept: "application/json" })
  if (body !== undefined) headers.set("content-type", "application/json")
  if (token) headers.set("authorization", `Bearer ${token}`)

  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal,
    })
  } catch (cause) {
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Couldn't reach the Makbots API.", cause })
  }

  const text = await response.text()
  let data: unknown = undefined
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) {
    throw new TRPCError({ code: codeFor(response.status), message: messageFrom(data) ?? response.statusText })
  }
  return data as T
}
