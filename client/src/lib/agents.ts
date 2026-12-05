/**
 * Agent helpers for the UI. The agents themselves come from the backend
 * (trpc.workspace.get); nothing here is data.
 */

export type AgentStatus =
  | "working"
  | "researching"
  | "needs-you"
  | "done"
  | "ready"
  | "paused"

export const STATUS_LABEL: Record<AgentStatus, string> = {
  working: "Working",
  researching: "Researching",
  "needs-you": "Needs you",
  done: "Done",
  ready: "Ready",
  paused: "Paused",
}

/**
 * A readable name from a model id, for places without the provider's list:
 * "claude-opus-5-5" → "Claude Opus 5.5", "gemini-2.5-pro" → "Gemini 2.5 Pro".
 */
export function modelName(id: string): string {
  const words = id
    .replace(/^models\//, "")
    .split("-")
    .filter((w) => !/^\d{8}$/.test(w)) // drop date snapshots (…-20250514)
  const out: string[] = []
  for (const w of words) {
    const prev = out[out.length - 1]
    // "5", "5" → "5.5" (Anthropic writes versions with dashes)
    if (/^\d+$/.test(w) && prev && /^\d+(\.\d+)?$/.test(prev) && !prev.includes(".")) out[out.length - 1] = `${prev}.${w}`
    else out.push(/^gpt$/i.test(w) ? "GPT" : w.charAt(0).toUpperCase() + w.slice(1))
  }
  return out.join(" ")
}

/** Short model name for tight spaces, e.g. "Opus 5.5". */
export function modelShortName(id: string): string {
  return modelName(id).replace(/^(Claude|Gemini) /, "")
}

/**
 * The characters an agent can look like, with art in /public/avators. Same
 * keys as the backend's (src/agents/characters.ts); an agent stores its own
 * (Agent.avatar), and a new one starts out named after it.
 */
export const CHARACTERS = [
  { key: "mak", tagline: "Keeps the whole crew on track" },
  { key: "riko", tagline: "Never leaves a message on read" },
  { key: "lilo", tagline: "Counts every coin twice" },
  { key: "tuki", tagline: "Reads the charts so you don't have to" },
  { key: "lumi", tagline: "Makes every launch sparkle" },
  { key: "koko", tagline: "Answers before you finish asking" },
  { key: "momo", tagline: "Knows every proposal by heart" },
  { key: "nori", tagline: "Clean data or no data" },
  { key: "boki", tagline: "Spots trouble a block away" },
  { key: "pipi", tagline: "Never lets a lead go cold" },
  { key: "tiko", tagline: "Ships it, then checks it twice" },
  { key: "miko", tagline: "Turns your reports into love letters" },
] as const

const CHARACTER_KEYS = new Set<string>(CHARACTERS.map((c) => c.key))

/**
 * An agent's character art: its own character, else one its name matches
 * (agents from before characters were stored); null shows an initial.
 */
export function avatarSrc(name: string, avatar?: string | null): string | null {
  const key = avatar ?? name.trim().toLowerCase()
  return CHARACTER_KEYS.has(key) ? `/avators/${key}.png` : null
}

/** "Mak" from "mak". */
export const displayName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)
