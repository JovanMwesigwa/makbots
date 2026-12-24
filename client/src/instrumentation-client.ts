// Runs in the browser before the app starts: analytics on (PostHog; see lib/analytics.ts).
import { startPosthog } from "@/lib/analytics"

startPosthog()
