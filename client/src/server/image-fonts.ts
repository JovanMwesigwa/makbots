import "server-only"

import { readFile } from "node:fs/promises"
import { join } from "node:path"

/**
 * The font the receipt slip image uses: JetBrains Mono (assets/fonts, under
 * the SIL Open Font License). The renderer reads .woff, not .woff2. Each path
 * is written out in full so the deployment's file tracing bundles the file.
 */
const font = (weight: 400 | 700 | 800, file: Promise<Buffer>) =>
  file.then((data) => ({ name: "Mono", weight, style: "normal" as const, data }))

export const imageFonts = Promise.all([
  font(400, readFile(join(process.cwd(), "assets/fonts/jetbrains-mono-latin-400-normal.woff"))),
  font(700, readFile(join(process.cwd(), "assets/fonts/jetbrains-mono-latin-700-normal.woff"))),
  font(800, readFile(join(process.cwd(), "assets/fonts/jetbrains-mono-latin-800-normal.woff"))),
])
