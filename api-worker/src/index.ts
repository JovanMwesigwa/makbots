import { Container, getContainer } from "@cloudflare/containers"
import { DurableObject } from "cloudflare:workers"

/**
 * The makbots API (../backend, its Dockerfile) on Cloudflare Containers: one
 * instance, which every request to this Worker goes to. It sleeps after a
 * quiet while and the next request wakes it (migrations, then the server: a
 * cold start of several seconds).
 *
 * The Heartbeat below runs the API's timers (trading-session checks,
 * position watches, order checks, sweeps) every 15 s, in place of Inngest
 * crons and chains that counted against its monthly allowance.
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
  "CHAT_KEEP_DAYS",
] as const

/** The secrets aren't in the generated Env (wrangler types sees only vars): read by name. */
type Settings = Partial<Record<(typeof SETTINGS)[number], string>>

const PORT = 3000
/** How often the API's timers run (the backend's HEARTBEAT_MS). */
const HEARTBEAT_MS = 15_000
/** The API's routes only this Worker may call (the heartbeat). */
const INTERNAL = "/internal/"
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
      // The Heartbeat below runs the timers: the API mustn't run its own.
      TIMERS_HEARTBEAT: "external",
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

/** The API, awake and on the current settings. */
async function awakeApi(env: Env) {
  const api = getContainer(env.API, "api")
  // Never in the way of a request: an older instance (mid-update) hasn't got it.
  await api.refresh().catch((error: unknown) => console.warn(`Settings check skipped: ${String(error)}`))
  // Waking up runs the migrations first: give it longer than the default.
  await api.startAndWaitForPorts({ ports: PORT, cancellationOptions: { portReadyTimeoutMS: 90_000 } })
  return api
}

/**
 * Proof a heartbeat came from here: an HMAC of a fixed label with
 * JWT_SECRET, as the API checks it (backend src/timers/heartbeat-signature.ts).
 */
async function heartbeatSignature(secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("makbots-heartbeat"))
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * The API's timers, every 15 s: one alarm that sets the next before it calls
 * the API (POST /internal/heartbeat), so a slow or failed call never stops
 * it. The cron below makes sure it's set (after a deploy, or if it stopped).
 */
export class Heartbeat extends DurableObject<Env> {
  /** Sets the alarm if it isn't. */
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now())
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + HEARTBEAT_MS)
    const secret = (this.env as unknown as Settings).JWT_SECRET
    if (!secret) return console.warn("No JWT_SECRET: the heartbeat can't sign.")
    try {
      const api = await awakeApi(this.env)
      const response = await api.fetch(
        new Request(`http://api${INTERNAL}heartbeat`, {
          method: "POST",
          headers: { "x-makbots-heartbeat": await heartbeatSignature(secret) },
        }),
      )
      if (!response.ok) console.warn(`Heartbeat: the API answered ${response.status}.`)
    } catch (error) {
      console.warn(`Heartbeat failed: ${String(error)}`)
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // The heartbeat's routes are for this Worker only (any case or doubled
    // slashes too: the API's router ignores both).
    const path = new URL(request.url).pathname.toLowerCase().replace(/\/{2,}/g, "/")
    if (path.startsWith(INTERNAL)) return new Response("Not found", { status: 404 })
    const api = await awakeApi(env)
    return api.fetch(request)
  },

  /** Every minute: the heartbeat's alarm is set. */
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await env.HEARTBEAT.getByName("main").start()
  },
} satisfies ExportedHandler<Env>
