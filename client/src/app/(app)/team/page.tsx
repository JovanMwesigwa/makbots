import type { Metadata } from "next"

import { TeamChat } from "@/components/team/team-chat"

export const metadata: Metadata = { title: "Team talk · Makbots" }

export default function TeamPage() {
  return <TeamChat />
}
