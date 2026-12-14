"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import { CheckIcon } from "lucide-react"

import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * The browser handing its account to the desktop app, by itself: once
 * signed in it gets a one-time code and opens
 * makbots-desktop://signin?code=… (the browser asks first), then says to
 * go back to the app. Safe without a click: the code is useless without
 * the secret the app that started this kept, and that link only reaches
 * the app on this computer, so a sign-in link someone else sends signs
 * nobody in. It expires in two minutes.
 */
export function DesktopHandoff({ challenge, email }: { challenge?: string; email?: string }) {
  const trpc = useTRPC()
  const [link, setLink] = React.useState<string>()
  const handoff = useMutation(
    trpc.auth.desktopHandoff.mutationOptions({
      onSuccess: ({ code }) => {
        const url = `makbots-desktop://signin?code=${encodeURIComponent(code)}`
        setLink(url)
        window.location.assign(url)
      },
    }),
  )

  // Once per page (not again on a second effect run in development).
  const started = React.useRef(false)
  React.useEffect(() => {
    if (!challenge || started.current) return
    started.current = true
    handoff.mutate({ challenge })
  }, [challenge, handoff])

  if (!challenge) {
    return (
      <Message title="Start in the Makbots app">
        This link has expired or is incomplete. Click Continue in browser in the app again.
      </Message>
    )
  }

  if (handoff.error) {
    return (
      <div className="flex flex-col gap-3">
        <Message title="That didn't work">Click Continue in browser in the Makbots app to try again.</Message>
        <FieldError>{errorInfo(handoff.error).message}</FieldError>
      </div>
    )
  }

  if (!link) {
    return (
      <div className="flex items-center gap-2.5 t-body text-g-3" role="status">
        <Spinner />
        Signing in to the Makbots app…
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-start gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-(--g-st-done-soft) text-(--g-st-done)">
          <CheckIcon className="size-5" aria-hidden />
        </span>
        <Message title="You're signed in">
          You can go back to the Makbots app{email ? (
            <>
              , signed in as <span className="t-body-strong text-g-1">{email}</span>
            </>
          ) : null}
          .
        </Message>
      </div>
      <p className="t-meta text-g-3">
        App didn&apos;t open?{" "}
        <a href={link} className="text-(--g-accent-text) underline-offset-3 hover:underline">
          Open Makbots
        </a>
      </p>
    </div>
  )
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h2 className="t-display-sm text-g-1">{title}</h2>
      <p className="t-body text-g-3">{children}</p>
    </div>
  )
}
