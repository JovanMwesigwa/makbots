import type { Metadata } from "next"

import { ChatSplit } from "@/components/agents/chat-split"
import { TEAM } from "@/components/agents/use-split"

export const metadata: Metadata = { title: "Team talk · Makbots" }

export default function TeamPage() {
  return <ChatSplit main={TEAM} />
}
