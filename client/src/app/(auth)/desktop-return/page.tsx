import type { Metadata } from "next"

import { DesktopReturn } from "@/components/auth/desktop-return"

export const metadata: Metadata = { title: "Back to Makbots · Makbots" }

/** The browser's last step of connecting an app from the desktop app. */
export default function DesktopReturnPage() {
  return <DesktopReturn />
}
