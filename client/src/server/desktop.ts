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

/**
 * Beside it, one the page's own scripts can read (the one above is
 * httpOnly): DesktopLinks opens links that leave makbots in the browser
 * when it's there. Says nothing secret: only that this is the app's window.
 */
export const DESKTOP_UI_COOKIE = "makbots_desktop_ui"
export const DESKTOP_UI_COOKIE_OPTIONS = { ...DESKTOP_COOKIE_OPTIONS, httpOnly: false }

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

/**
 * Connecting an app from the desktop app happens in the browser (Google and
 * others refuse sign-in in an app's own window). This cookie, set in the
 * browser on the way out (/api/desktop/browser), says the connection is the
 * app's: coming back, the browser hands the result to the app
 * (/desktop-return) instead of opening makbots itself, signed out.
 */
export const DESKTOP_RETURN_COOKIE = "makbots_desktop_return"
export const DESKTOP_RETURN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const, // sent on the provider's top-level redirect back
  path: "/api/integrations",
  maxAge: 15 * 60,
}

/** The sign-in pages connecting an app goes through: the only places /api/desktop/browser sends the browser. */
const BROWSER_HOSTS = new Set(["accounts.google.com", "github.com", "linear.app"])
export function browserDestination(value: unknown): URL | undefined {
  if (typeof value !== "string") return undefined
  try {
    const url = new URL(value)
    return url.protocol === "https:" && BROWSER_HOSTS.has(url.hostname) ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * A provider's sign-in page to send the user to: as it is in a browser; in
 * the desktop app, by way of /api/desktop/browser, which the app opens in
 * the browser.
 */
export async function connectUrl({ url }: { url: string }): Promise<{ url: string }> {
  if (!(await inDesktopApp()) || !browserDestination(url)) return { url }
  return { url: `/api/desktop/browser?to=${encodeURIComponent(url)}` }
}

