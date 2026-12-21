/**
 * Hiring an agent from somewhere else (a group's members): the hire screen
 * gets where to go back to (`?back=`), and goes back there with the new
 * agent's id (`hired=`), so the group can tick them. Only paths inside the
 * app, never another site.
 */

/** Where hiring should come back to, if it's a path in the app. */
export function backPath(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null
  return value
}

/**
 * The hire screen, coming back to `back` afterwards; with `group`, the new
 * agent also joins that group chat (hired from its session form, to crew it).
 */
export function hireHref(back: string, group?: string) {
  const query = new URLSearchParams({ back, ...(group && { group }) })
  return `/settings/agents/new?${query}`
}

/** A session form left to hire an agent: kept in this tab until it's back. */
const draftKey = (teamChatId: string) => `makbots_session_draft:${teamChatId}`

export function keepDraft(teamChatId: string, draft: unknown) {
  try {
    sessionStorage.setItem(draftKey(teamChatId), JSON.stringify(draft))
  } catch {
    // Storage off: the form starts empty again.
  }
}

/** The form as it was left, if it was (only in the browser). */
export function keptDraft<T>(teamChatId: string): T | null {
  if (typeof window === "undefined") return null
  try {
    const kept = sessionStorage.getItem(draftKey(teamChatId))
    return kept ? (JSON.parse(kept) as T) : null
  } catch {
    return null
  }
}

export function dropDraft(teamChatId: string) {
  try {
    sessionStorage.removeItem(draftKey(teamChatId))
  } catch {
    // Nothing kept.
  }
}

/** `back`, with the agent just hired. */
export function withHired(back: string, agentId: string) {
  return `${back}${back.includes("?") ? "&" : "?"}hired=${encodeURIComponent(agentId)}`
}
