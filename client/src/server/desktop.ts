import "server-only"

import { cookies } from "next/headers"

/**
 * Set in the desktop app's window (it opens /api/desktop/start first), so
 * sign in and sign up show "Continue in browser" there instead of the forms:
 * the user signs in or up in their browser, which hands the account to the
 * app (/desktop-signin).
 */
export const DESKTOP_COOKIE = "makbots_desktop"
export const DESKTOP_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 365 * 24 * 60 * 60,
}

/** Whether this page is showing in the desktop app's window. */
export async function inDesktopApp() {
  return (await cookies()).get(DESKTOP_COOKIE)?.value === "1"
}

/** Sign in or sign up: which page the browser opens on. */
export type DesktopMode = "signin" | "signup"
export const desktopMode = (value: unknown): DesktopMode => (value === "signup" ? "signup" : "signin")

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/
/** The desktop app's challenge (SHA-256 of its secret), if it's well formed. */
export const desktopChallenge = (value: unknown) =>
  typeof value === "string" && BASE64URL_43.test(value) ? value : undefined
