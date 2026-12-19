import type { Metadata } from "next"

import { TeamIndex } from "@/components/team/team-index"

export const metadata: Metadata = { title: "Team talk · Makbots" }

/** The first group chat (old links to /team land here). */
export default function TeamPage() {
  return <TeamIndex />
}
