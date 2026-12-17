import { Container, getContainer } from "@cloudflare/containers"

/**
 * The makbots API (../backend, its Dockerfile) on Cloudflare Containers: one
 * instance, which every request to this Worker goes to. It sleeps after a
 * quiet while and the next request wakes it (migrations, then the server: a
 * cold start of several seconds).
 */

/** The API's settings, from this Worker's secrets and vars (`wrangler secret put …`). */
const SETTINGS = [
  "DATABASE_URL",
  "JWT_SECRET",
  "SECRETS_ENCRYPTION_KEY",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
  "INNGEST_SERVE_ORIGIN",
  "APP_URL",
  "TELEGRAM_WEBHOOK_URL",
  "TEXTILE_API_KEY",
  "TEXTILE_TEST_API_KEY",
  "RELAY_API_KEY",
  "JUPITER_API_KEY",
  "JUPITER_RPS",
  "ZEROX_API_KEY",
  "LIMITLESS_API_KEY",
  "LIMITLESS_API_SECRET",
  "ALTANA_APP_CODE",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_APP_SLUG",
  "GITHUB_REDIRECT_URI",
  "LINEAR_CLIENT_ID",
  "LINEAR_CLIENT_SECRET",
  "LINEAR_REDIRECT_URI",
] as const

/** The secrets aren't in the generated Env (wrangler types sees only vars): read by name. */
type Settings = Partial<Record<(typeof SETTINGS)[number], string>>

const PORT = 3000
/** Storage key: the fingerprint of the settings the running container started with. */
const STARTED_WITH = "startedWith"

/** A SHA-256 of the settings (never the settings themselves), to tell when they've changed. */
async function fingerprint(settings: Record<string, string>): Promise<string> {
  const text = JSON.stringify(Object.entries(settings).sort(([a], [b]) => a.localeCompare(b)))
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

export class Api extends Container {
  defaultPort = PORT
  sleepAfter = "2h"

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    const settings = env as unknown as Settings
    this.envVars = {
      ...Object.fromEntries(SETTINGS.flatMap((key) => (settings[key] ? [[key, settings[key]]] : []))),
      // Changes with every deploy, so a container still on the last image is
      // restarted (see refresh), and /version tells the deploy when it's live.
      DEPLOY_VERSION: env.CF_VERSION_METADATA.id,
    }
  }

  /** Checked once per version of this Worker (a changed secret makes a new one). */
  private checked = false

  override async onStart() {
    await this.ctx.storage.put(STARTED_WITH, await fingerprint(this.envVars as Record<string, string>))
  }

  /**
   * A container reads its settings only when it starts, so one already
   * running keeps a secret's old value after `wrangler secret put`, and
   * the last deploy's image. Stops it when it started with other settings
   * (a new secret, or a new deploy: DEPLOY_VERSION) or before this check
   * existed: the next request starts it again with the current ones.
   */
  async refresh(): Promise<void> {
    if (this.checked) return
    this.checked = true
    if (!this.ctx.container?.running) return
    const now = await fingerprint(this.envVars as Record<string, string>)
    if ((await this.ctx.storage.get<string>(STARTED_WITH)) === now) return
    console.log("Settings changed since the API started: restarting it.")
    await this.destroy().catch((error: unknown) => console.warn(`Couldn't stop the API: ${String(error)}`))
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const api = getContainer(env.API, "api")
    // Never in the way of a request: an older instance (mid-update) hasn't got it.
    await api.refresh().catch((error: unknown) => console.warn(`Settings check skipped: ${String(error)}`))
    // Waking up runs the migrations first: give it longer than the default.
    await api.startAndWaitForPorts({ ports: PORT, cancellationOptions: { portReadyTimeoutMS: 90_000 } })
    return api.fetch(request)
  },
} satisfies ExportedHandler<Env>
