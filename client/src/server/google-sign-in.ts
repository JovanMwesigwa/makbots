import "server-only"

import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * "Sign in with Google", the browser side: /api/auth/google sends the user
 * to Google, /api/auth/google/callback brings them back. Between the two, a
 * short-lived HttpOnly cookie keeps `state` (checked on the way back, so
 * nobody else can finish a sign-in in this browser), the PKCE verifier (the
 * backend needs it to redeem the code) and where to go after.
 */
export const GOOGLE_COOKIE = "makbots_google"
export const GOOGLE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const, // sent on Google's top-level redirect back
  path: "/api/auth/google",
  maxAge: 10 * 60,
}

export interface GoogleLogin {
  state: string
  verifier: string
  next: string
  /** Set when the desktop app started it: SHA-256 of a secret only the app has (see /desktop-signin). */
  desktop?: string
}

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/
/** The desktop app's challenge, if it's well formed. */
export const desktopChallenge = (value: unknown) =>
  typeof value === "string" && BASE64URL_43.test(value) ? value : undefined

/** A new login: random state and PKCE verifier, and the challenge Google gets. */
export function newGoogleLogin(next: string, desktop?: string): GoogleLogin & { challenge: string } {
  const verifier = randomBytes(48).toString("base64url")
  return {
    state: randomBytes(32).toString("base64url"),
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
    next: safeNext(next),
    desktop: desktopChallenge(desktop),
  }
}

export const encodeLogin = (login: GoogleLogin) =>
  Buffer.from(
    JSON.stringify({ state: login.state, verifier: login.verifier, next: login.next, desktop: login.desktop }),
  ).toString("base64url")

export function decodeLogin(value: string | undefined): GoogleLogin | null {
  if (!value) return null
  try {
    const login = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<GoogleLogin>
    if (typeof login.state !== "string" || typeof login.verifier !== "string") return null
    return {
      state: login.state,
      verifier: login.verifier,
      next: safeNext(login.next),
      desktop: desktopChallenge(login.desktop),
    }
  } catch {
    return null
  }
}

/** Constant-time, so the comparison doesn't leak how much of a guess was right. */
export function sameState(a: string, b: string | null): boolean {
  if (!b) return false
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Only paths on this site: never another origin (open redirect). */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
    ? next
    : "/"
}

/** Why a Google sign-in didn't work, for /signin?error= (codes, so the page's text can't be set from a link). */
export type GoogleError = "google" | "google_unavailable" | "google_linked" | "google_unverified"
