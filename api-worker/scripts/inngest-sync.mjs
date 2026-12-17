/**
 * Syncs the deployed API with Inngest Cloud, so functions added in this
 * deploy are registered (an event for an unregistered function is dropped).
 * Runs after `wrangler deploy` (`pnpm run deploy`), or alone as
 * `pnpm inngest:sync`.
 *
 * Right after a deploy the last version's container can still answer, and
 * a sync then registers the old functions. So it first waits until the
 * API's /version is the version deployed (wrangler deployments status),
 * then sends a PUT to /api/inngest, which makes the API register itself at
 * the address in INNGEST_SERVE_ORIGIN (wrangler.jsonc).
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
const origin = config.match(/"INNGEST_SERVE_ORIGIN"\s*:\s*"([^"]+)"/)?.[1]
if (!origin) {
  console.error("✘ INNGEST_SERVE_ORIGIN isn't in wrangler.jsonc's vars: can't sync Inngest.")
  process.exit(1)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** The version wrangler deployed: the one with the largest share of traffic. */
function deployedVersion() {
  const out = execFileSync("npx", ["wrangler", "deployments", "status", "--json"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  })
  const { versions } = JSON.parse(out)
  return [...versions].sort((a, b) => b.percentage - a.percentage)[0]?.version_id
}

const expected = deployedVersion()
if (!expected) {
  console.error("✘ wrangler shows no deployed version: can't tell when the API is live.")
  process.exit(1)
}

// Each request also makes the Worker restart a container still on the last version.
const VERSION_TRIES = 20
const VERSION_WAIT_MS = 15_000
let live = null
for (let i = 1; i <= VERSION_TRIES; i++) {
  try {
    const res = await fetch(`${origin}/version`, { signal: AbortSignal.timeout(120_000) })
    if (res.ok) live = (await res.json()).version ?? null
  } catch {}
  if (live === expected) break
  console.warn(`… Waiting for version ${expected} (try ${i}/${VERSION_TRIES}): the API answers ${live ?? "no version"}`)
  if (i < VERSION_TRIES) await sleep(VERSION_WAIT_MS)
}
if (live !== expected) {
  console.error(`✘ The API still isn't on version ${expected}, so Inngest wasn't synced. Run \`pnpm inngest:sync\` in api-worker once it is.`)
  process.exit(1)
}
console.log(`✔ The API is on version ${expected}.`)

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
  // A 4xx other than 409 (a container without the origin) won't fix itself.
  if (status >= 400 && status < 500 && status !== 409) {
    console.error(`✘ Inngest sync refused (${status}): ${body.slice(0, 300)}`)
    process.exit(1)
  }
  console.warn(`… Inngest sync try ${i}/${TRIES}: ${status || "no answer"} ${body.slice(0, 200)}`)
  if (i < TRIES) await sleep(WAIT_MS)
}
console.error("✘ Couldn't sync Inngest. Run `pnpm inngest:sync` in api-worker, or Resync in the Inngest dashboard.")
process.exit(1)
