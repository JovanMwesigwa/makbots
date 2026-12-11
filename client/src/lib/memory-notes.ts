/**
 * An agent's memory (Agent.memory) as notes: its text is kept as is, one
 * note per line ("- note" when the agent saved it), grouped under any
 * markdown headings in it. Editing or forgetting a note changes only its
 * line.
 */

export interface MemoryNote {
  /** The line it's on. */
  line: number
  text: string
  /** The heading it's under ("" for none). */
  group: string
}

const HEADING = /^\s*#{1,6}\s+(.*\S)\s*$/
const BULLET = /^(\s*(?:[-*•]|\d+[.)])\s+)/

export function memoryNotes(memory: string): MemoryNote[] {
  const notes: MemoryNote[] = []
  let group = ""
  memory.split("\n").forEach((raw, line) => {
    const heading = HEADING.exec(raw)
    if (heading) {
      group = heading[1]
      return
    }
    const text = raw.replace(BULLET, "").trim()
    if (text) notes.push({ line, text, group })
  })
  return notes
}

/** The note on `line` rewritten (keeping its bullet). */
export function editNote(memory: string, line: number, text: string): string {
  const lines = memory.split("\n")
  const bullet = BULLET.exec(lines[line] ?? "")?.[1] ?? "- "
  lines[line] = bullet + text.replace(/\s+/g, " ").trim()
  return lines.join("\n")
}

/** The note on `line` taken out; `removed` puts it back. */
export function forgetNote(memory: string, line: number): { memory: string; removed: string } {
  const lines = memory.split("\n")
  const [removed = ""] = lines.splice(line, 1)
  return { memory: lines.join("\n"), removed }
}

/** A forgotten line back where it was (or at the end, if the memory got shorter). */
export function restoreNote(memory: string, line: number, removed: string): string {
  const lines = memory ? memory.split("\n") : []
  lines.splice(Math.min(line, lines.length), 0, removed)
  return lines.join("\n")
}
