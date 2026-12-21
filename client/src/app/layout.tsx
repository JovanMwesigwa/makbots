import type { Metadata } from "next"
import { Bricolage_Grotesque, Inter } from "next/font/google"

import { DesktopLinks } from "@/components/desktop-links"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/toast"
import { TRPCReactProvider } from "@/trpc/client"
import { TooltipProvider } from "@/components/ui/tooltip"
import "./globals.css"

// Variable fonts: the design uses in-between weights (440, 550, 630).
const inter = Inter({ variable: "--font-inter", subsets: ["latin"] })
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"] })

const TITLE = "Makbots · AI agents that trade together"
const DESCRIPTION =
  "An AI trading desk that works as one: put a crew of agents in a group chat, give them a budget and a strategy, and they trade Hyperliquid together for hours. A scout finds markets, an analyst plans trades, a risk manager checks each one and a trader places them, within limits you set and code enforces. Start on paper; watch it live; step in any time."
/** Shorter, for link cards (X cuts long ones). */
const SHARE_DESCRIPTION =
  "Put a crew of AI agents on the markets. They find, plan, check and place trades together for hours, within limits code enforces. Watch it live."

/** The site's own address, for links and the shared card's image (Vercel's production domain, or local). */
const SITE = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "http://localhost:3001"

// The card a shared link shows comes from these and app/opengraph-image.tsx.
export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Makbots",
    title: TITLE,
    description: SHARE_DESCRIPTION,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: SHARE_DESCRIPTION,
  },
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${bricolage.variable}`} suppressHydrationWarning>
      <body>
        <DesktopLinks />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <TRPCReactProvider>
            <Toaster>
              <TooltipProvider>{children}</TooltipProvider>
            </Toaster>
          </TRPCReactProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
