// `pnpm bootstrap` from the repo root: installs every package's dependencies
// (each folder has its own lockfile) and creates backend/.env from its
// example if it's missing. Safe to run again: it never overwrites it.
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync } from "node:fs"

const PACKAGES = ["backend", "client", "desktop", "api-worker"]
// The API won't start without its env file; the web app runs on defaults.
const ENV_FILES = [["backend/.env.example", "backend/.env"]]

for (const dir of PACKAGES) {
  console.log(`\n→ Installing ${dir}`)
  const result = spawnSync("pnpm", ["install"], { cwd: dir, stdio: "inherit" })
  if (result.status !== 0) {
    console.error(`\n✗ pnpm install failed in ${dir}`)
    process.exit(result.status ?? 1)
  }
}

for (const [example, target] of ENV_FILES) {
  if (existsSync(target) || !existsSync(example)) continue
  copyFileSync(example, target)
  console.log(`\n→ Created ${target} from ${example}: fill in its values`)
}

console.log("\n✓ Done. Start everything with: pnpm dev")
