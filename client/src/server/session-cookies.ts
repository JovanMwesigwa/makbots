/**
 * The session lives in two httpOnly cookies (JavaScript can't read them):
 * the short-lived access token (15 min, sent to the API) and the refresh
 * token (30 days, swapped for a new pair by the proxy when the access token
 * runs out). Shared by the tRPC auth router and src/proxy.ts.
 */
export const ACCESS_TOKEN_COOKIE = "makbots_access_token"
export const REFRESH_TOKEN_COOKIE = "makbots_refresh_token"
/** Which of the user's organisations the dashboard shows (an id; checked against membership). */
export const ACTIVE_ORGANISATION_COOKIE = "makbots_organisation"

const REFRESH_MAX_AGE = 30 * 24 * 60 * 60 // the backend's refresh token lifetime

export interface Tokens {
  accessToken: string
  refreshToken: string
  /** Seconds until the access token expires. */
  expiresIn: number
}

interface CookieOptions {
  httpOnly: true
  secure: boolean
  sameSite: "lax"
  path: "/"
  maxAge: number
}

const base = () => ({
  httpOnly: true as const,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/" as const,
})

/** [name, value, options] for both cookies; the access cookie expires a little before its token. */
export function sessionCookies(tokens: Tokens): [string, string, CookieOptions][] {
  return [
    [ACCESS_TOKEN_COOKIE, tokens.accessToken, { ...base(), maxAge: Math.max(tokens.expiresIn - 30, 30) }],
    [REFRESH_TOKEN_COOKIE, tokens.refreshToken, { ...base(), maxAge: REFRESH_MAX_AGE }],
  ]
}

/** Options for the active-organisation cookie (a year; it's a preference, not a credential). */
export function activeOrganisationCookie(): CookieOptions {
  return { ...base(), maxAge: 365 * 24 * 60 * 60 }
}

export const API_URL = process.env.API_URL ?? "http://localhost:3000"
