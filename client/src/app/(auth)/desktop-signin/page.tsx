import type { Metadata } from "next"

import { DesktopHandoff } from "@/components/auth/desktop-handoff"

export const metadata: Metadata = { title: "Back to Makbots · Makbots" }

/** The browser's last step of a Google sign-in started in the desktop app. */
export default function DesktopSignInPage() {
  return <DesktopHandoff />
}
