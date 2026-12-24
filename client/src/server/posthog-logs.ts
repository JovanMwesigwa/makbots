import "server-only"

import { SeverityNumber, type Logger } from "@opentelemetry/api-logs"
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http"
import { resourceFromAttributes } from "@opentelemetry/resources"
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs"
import { after } from "next/server"

let provider: LoggerProvider | null = null
let logger: Logger | null = null
let warned = false

/** A logger that exports to PostHog Logs only, or null when PostHog isn't configured. */
function getLogger(): Logger | null {
  if (logger) return logger

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim()
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim()
  if (!token || !host) {
    if (!warned && process.env.NODE_ENV !== "production") {
      warned = true
      const name = token ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN"
      console.warn(
        `${name} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${name} is configured`,
      )
    }
    return null
  }

  // Not registered globally, so only what is logged through this module is exported.
  provider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": "makbots-web" }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host.replace(/\/$/, "")}/i/v1/logs`,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          timeoutMillis: 2000,
        }),
      }),
    ],
  })
  logger = provider.getLogger("makbots-web")
  return logger
}

/**
 * Writes one line to PostHog Logs and sends it after the response, so it never
 * delays or fails a request. Call it only while handling a request. Never pass
 * user data, secrets or error messages.
 */
export function logToPostHog(
  level: "info" | "warn" | "error",
  body: string,
  attributes: Record<string, string | number> = {},
): void {
  const log = getLogger()
  if (!log) return

  log.emit({
    severityNumber: { info: SeverityNumber.INFO, warn: SeverityNumber.WARN, error: SeverityNumber.ERROR }[level],
    severityText: level.toUpperCase(),
    body,
    attributes,
  })
  // `after` keeps the Worker alive for the send.
  after(() => provider?.forceFlush().catch(() => {}))
}
