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
  "APP_URL",
  "TELEGRAM_WEBHOOK_URL",
  "TEXTILE_API_KEY",
  "TEXTILE_TEST_API_KEY",
  "RELAY_API_KEY",
  "JUPITER_API_KEY",
  "JUPITER_RPS",
  "ZEROX_API_KEY",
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

export class Api extends Container {
  defaultPort = PORT
  sleepAfter = "2h"

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    const settings = env as unknown as Settings
    this.envVars = Object.fromEntries(SETTINGS.flatMap((key) => (settings[key] ? [[key, settings[key]]] : [])))
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const api = getContainer(env.API, "api")
    // Waking up runs the migrations first: give it longer than the default.
    await api.startAndWaitForPorts({ ports: PORT, cancellationOptions: { portReadyTimeoutMS: 90_000 } })
    return api.fetch(request)
  },
} satisfies ExportedHandler<Env>
