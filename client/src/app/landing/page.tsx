import type { Metadata } from "next"

import { LandingPage } from "@/components/landing/landing-page"

export const metadata: Metadata = {
  title: "Makbots · AI agents for Web3 teams",
  description:
    "AI agents that run your ops and work onchain: pay, swap, lend and bridge across dApps, from wallets you control. Bring your own AI key.",
}

/** The front page: the proxy shows it at / to visitors who aren't signed in. */
export default function Landing() {
  return <LandingPage />
}
