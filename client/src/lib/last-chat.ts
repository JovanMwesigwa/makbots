/**
 * The chat the user was last in, kept in a cookie so the home page (on
 * the server) can open it again: "/agents/<id>" or "/team/<id>".
 */
export const LAST_CHAT_COOKIE = "makbots_last_chat"

const CHAT_PATH = /^\/(agents|team)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The chat a path is, as the cookie keeps it: null for anything else (settings, apps, a chat's sub-page). */
export function chatPath(path: string | undefined | null): string | null {
  return path && CHAT_PATH.test(path) ? path : null
}

/** Remembers it (in the browser): a year, for this site only. */
export function rememberChat(path: string) {
  const chat = chatPath(path)
  if (!chat) return
  document.cookie = `${LAST_CHAT_COOKIE}=${encodeURIComponent(chat)}; path=/; max-age=31536000; samesite=lax`
}

/** Forgets it, when that chat is deleted. */
export function forgetChat(path: string) {
  if (!document.cookie.includes(encodeURIComponent(path))) return
  document.cookie = `${LAST_CHAT_COOKIE}=; path=/; max-age=0; samesite=lax`
}
