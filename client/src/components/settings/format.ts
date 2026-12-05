/** "2 Dec 2026" */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
}

/** "MO" from "Maya Okafor", "S" from "sam@…" when there's no name. */
export function initials(name: string | null, email: string): string {
  const source = name?.trim() || email
  const parts = source.split(/[\s@.]+/).filter(Boolean)
  return parts.length > 1 && name ? (parts[0][0] + parts[1][0]).toUpperCase() : source[0].toUpperCase()
}

export const HTTP_URL = /^https?:\/\/[^\s]+\.[^\s]+$/i
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
