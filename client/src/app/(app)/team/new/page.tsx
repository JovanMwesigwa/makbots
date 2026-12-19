import type { Metadata } from "next"

import { TeamChatSettings } from "@/components/team/team-chat-settings"

export const metadata: Metadata = { title: "Create a group · Makbots" }

export default function NewGroupPage() {
  return <TeamChatSettings />
}
