import type { Metadata } from "next"
import { Bricolage_Grotesque, Inter } from "next/font/google"

import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/toast"
import { TRPCReactProvider } from "@/trpc/client"
import { TooltipProvider } from "@/components/ui/tooltip"
import "./globals.css"

// Variable fonts: the design uses in-between weights (440, 550, 630).
const inter = Inter({ variable: "--font-inter", subsets: ["latin"] })
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"] })

export const metadata: Metadata = {
  title: "Makbots",
  description: "Your operations team of AI agents.",
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${bricolage.variable}`} suppressHydrationWarning>
      <body>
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
