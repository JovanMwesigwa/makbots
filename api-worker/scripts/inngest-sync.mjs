/**
 * Syncs the deployed API with Inngest Cloud, so functions added in this
 * deploy are registered (an event for an unregistered function is dropped).
 * Runs after `wrangler deploy` (`pnpm run deploy`), or alone as
 * `pnpm inngest:sync`.
 *
 * A PUT to /api/inngest makes the API register itself, at the address in
 * INNGEST_SERVE_ORIGIN (wrangler.jsonc). The first request after a deploy
 * wakes or restarts the container (migrations first), so it retries.
 */
import { readFileSync } from "node:fs"

const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
const origin = config.match(/"INNGEST_SERVE_ORIGIN"\s*:\s*"([^"]+)"/)?.[1]
if (!origin) {
  console.error("✘ INNGEST_SERVE_ORIGIN isn't in wrangler.jsonc's vars: can't sync Inngest.")
  process.exit(1)
}

const url = `${origin}/api/inngest`
const TRIES = 8
const WAIT_MS = 15_000

for (let i = 1; i <= TRIES; i++) {
  let status = 0
  let body = ""
  try {
    const res = await fetch(url, { method: "PUT", signal: AbortSignal.timeout(120_000) })
    status = res.status
    body = await res.text()
  } catch (error) {
    body = String(error)
  }
  if (status === 200) {
    let modified = false
    try {
      modified = JSON.parse(body).modified === true
    } catch {}
    console.log(`✔ Inngest synced (${url})${modified ? ": functions changed" : ": no function changes"}.`)
    process.exit(0)
  }
  // 4xx other than 409 (a container without the origin, mid-update) won't fix itself.
  if (status >= 400 && status < 500 && status !== 409) {
    console.error(`✘ Inngest sync refused (${status}): ${body.slice(0, 300)}`)
    process.exit(1)
  }
  console.warn(`… Inngest sync try ${i}/${TRIES}: ${status || "no answer"} ${body.slice(0, 200)}`)
  if (i < TRIES) await new Promise((r) => setTimeout(r, WAIT_MS))
}
console.error("✘ Couldn't sync Inngest. Run `pnpm inngest:sync` in api-worker, or Resync in the Inngest dashboard.")
process.exit(1)
