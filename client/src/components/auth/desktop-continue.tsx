"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowUpRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"

/** /signin?error= codes from /api/auth/desktop, the app's last step. */
const ERRORS: Record<string, string> = {
  desktop: "That sign-in didn't go through. Continue in your browser again.",
  desktop_unavailable: "Can't reach Makbots right now. Try again in a moment.",
}

const COPY = {
  signin: {
    title: "Sign in to Makbots",
    body: "You'll sign in in your browser, with your saved passwords or Google account. Makbots signs in here when you're done.",
    switch: { text: "New to Makbots?", link: "Create an account", href: "/signup" },
  },
  signup: {
    title: "Create your account",
    body: "You'll create your account in your browser, with an email or your Google account. Makbots signs in here when you're done.",
    switch: { text: "Have an account?", link: "Sign in", href: "/signin" },
  },
}

/**
 * Sign in and sign up in the desktop app: one button that continues in the
 * browser. The app catches the link (/api/desktop/continue) and opens the
 * browser on /desktop-signin with a challenge only it can answer; the
 * browser hands the account back through a makbots-desktop:// link.
 */
export function DesktopContinue({ mode, error }: { mode: "signin" | "signup"; error?: string }) {
  const copy = COPY[mode]
  // The app says it opened the browser (an event: the page has no native access).
  const [opened, setOpened] = React.useState(false)

  React.useEffect(() => {
    const onOpened = () => setOpened(true)
    window.addEventListener("makbots:continue-in-browser", onOpened)
    return () => window.removeEventListener("makbots:continue-in-browser", onOpened)
  }, [])

  const message = error ? ERRORS[error] : undefined

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">{copy.title}</h2>
        <p className="t-body text-g-3">{copy.body}</p>
      </div>

      <div className="flex flex-col gap-2">
        {/* A plain link: the app catches it before it loads. */}
        <Button
          size="lg"
          className="h-10 w-full"
          variant={opened ? "outline" : "default"}
          nativeButton={false}
          render={<a href={`/api/desktop/continue?mode=${mode}`} />}
        >
          {opened ? "Open the browser again" : "Continue in browser"}
          <ArrowUpRight data-icon="inline-end" />
        </Button>
        {opened ? (
          <p className="t-meta text-g-3" role="status">
            Finish in your browser. Makbots signs in here when you&apos;re done.
          </p>
        ) : (
          message && <FieldError>{message}</FieldError>
        )}
      </div>

      <p className="t-body text-g-3">
        {copy.switch.text}{" "}
        <Link href={copy.switch.href} className="t-body-strong text-(--g-accent-text) underline-offset-3 hover:underline">
          {copy.switch.link}
        </Link>
      </p>
    </div>
  )
}
