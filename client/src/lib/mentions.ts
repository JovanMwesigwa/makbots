/** What names everyone in a team chat (the backend's EVERYONE in team-chat/mentions.ts). */
export const EVERYONE = ["all", "everyone"]

/**
 * "@Name" for each of the names, whole and in any case (longest first, so
 * "@Ana Lee" isn't "@Ana"), as the backend reads them. Its one group is the
 * mention, so `text.split(pattern)` puts mentions at the odd indexes.
 */
export function mentionPattern(names: readonly string[]): RegExp | null {
  const usable = names.filter((n) => n.trim())
  if (usable.length === 0) return null
  const escaped = [...usable].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  return new RegExp(`(?<![\\w@])(@(?:${escaped.join("|")}))(?![\\w-])`, "giu")
}
