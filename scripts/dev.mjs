// `pnpm dev` from the repo root: starts Postgres and the Inngest Dev Server
// in Docker, applies database migrations, then runs the API (:3000) and the
// web app (:3001) together, each line prefixed with where it came from.
// Ctrl+C stops the API and the app; the Docker services keep running
// (stop them with `pnpm services:down`).
import { spawn, spawnSync } from "node:child_process"

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts }).status === 0

if (!run("docker", ["info"], { stdio: "ignore" })) {
  console.error("✗ Docker isn't running. Start Docker Desktop, then run pnpm dev again.")
  process.exit(1)
}

console.log("→ Starting Postgres (:5433) and the Inngest Dev Server (:8288)")
if (
  !run("docker", ["compose", "-f", "backend/docker-compose.yml", "up", "-d", "--wait"]) ||
  !run("docker", ["compose", "-f", "inngest/docker-compose.yml", "up", "-d"])
) {
  process.exit(1)
}

console.log("→ Applying database migrations")
if (!run("pnpm", ["db:deploy"], { cwd: "backend" })) process.exit(1)

const PROCESSES = [
  { name: "api", color: 36, cwd: "backend", args: ["start:dev"] },
  { name: "web", color: 35, cwd: "client", args: ["dev"] },
]
const children = []
let stopping = false

for (const { name, color, cwd, args } of PROCESSES) {
  const tag = `\x1b[${color}m${name.padEnd(3)} │\x1b[0m `
  const child = spawn("pnpm", args, { cwd, detached: true, env: { ...process.env, FORCE_COLOR: "1" } })
  const prefix = (stream, out) => {
    let rest = ""
    stream.on("data", (chunk) => {
      const lines = (rest + chunk).split("\n")
      rest = lines.pop()
      for (const line of lines) out.write(tag + line + "\n")
    })
  }
  prefix(child.stdout, process.stdout)
  prefix(child.stderr, process.stderr)
  child.on("exit", (code) => {
    if (stopping) return
    console.error(`${tag}exited with code ${code}; stopping the rest`)
    stop(code ?? 1)
  })
  children.push(child)
}

console.log("→ API http://localhost:3000 · App http://localhost:3001 · Inngest http://localhost:8288")

function stop(code = 0) {
  stopping = true
  for (const child of children) {
    // Each child leads its own process group, so this also stops the
    // watchers and servers pnpm started under it.
    try {
      process.kill(-child.pid, "SIGTERM")
    } catch {}
  }
  setTimeout(() => process.exit(code), 500)
}
process.on("SIGINT", () => stop())
process.on("SIGTERM", () => stop())
