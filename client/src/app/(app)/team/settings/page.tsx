import type { Metadata } from "next"

import { TeamChatSettings } from "@/components/team/team-chat-settings"

export const metadata: Metadata = { title: "Team talk settings · Makbots" }

export default function TeamSettingsPage() {
  return <TeamChatSettings />
}
