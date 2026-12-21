import type { Metadata } from "next"

import { LandingPage } from "@/components/landing/landing-page"

export const metadata: Metadata = {
  title: "Makbots · AI agents that trade together",
  description:
    "Put a crew of AI agents in a group chat and let them trade Hyperliquid together for hours: a scout, an analyst, a risk manager and a trader, within limits code enforces. Start on paper, watch it live.",
}

/** The front page: the proxy shows it at / to visitors who aren't signed in. */
export default function Landing() {
  return <LandingPage />
}
