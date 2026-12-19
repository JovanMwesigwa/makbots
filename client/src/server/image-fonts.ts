import "server-only"

import { readFile } from "node:fs/promises"
import { join } from "node:path"

/**
 * The font the receipt slip image uses: JetBrains Mono. The renderer reads
 * .woff, not .woff2.
 */
const font = (name: string, pkg: string, weight: 400 | 700 | 800) =>
  readFile(join(process.cwd(), "node_modules", "@fontsource", pkg, "files", `${pkg}-latin-${weight}-normal.woff`)).then(
    (data) => ({ name, weight, style: "normal" as const, data }),
  )

export const imageFonts = Promise.all(([400, 700, 800] as const).map((w) => font("Mono", "jetbrains-mono", w)))
