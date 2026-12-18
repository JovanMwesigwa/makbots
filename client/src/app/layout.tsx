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

const TITLE = "Makbots · AI agents that trade with you"
const DESCRIPTION =
  "AI agents that trade with you: perps, prediction markets, stocks, gold and spot on Hyperliquid, Polymarket, Uniswap, CoW Protocol and Jupiter. Tell an agent what you want; it sets up the order or the bet and places it when you approve, from wallets you control, within rules you set. On your desktop or in the cloud."
/** Shorter, for link cards (X cuts long ones). */
const SHARE_DESCRIPTION =
  "Tell an agent what you want. It reads the markets, sets up the trade or the bet, and places it when you approve. On your desktop or in the cloud."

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
