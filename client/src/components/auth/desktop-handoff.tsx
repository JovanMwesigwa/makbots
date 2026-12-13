"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"

import { useSignOut } from "@/components/auth/use-sign-out"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * The browser handing its account to the desktop app: "Open Makbots" gets a
 * one-time code and opens makbots-desktop://signin?code=… (the browser asks
 * first). The code is useless without the secret the app kept, and expires
 * in two minutes, so it's safe in that link. A click, not automatic, so the
 * user sees which account the app gets.
 */
export function DesktopHandoff({ challenge, email, here }: { challenge?: string; email?: string; here?: string }) {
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
  const signOut = useSignOut(here ? `/signin?next=${encodeURIComponent(here)}` : "/signin")

  if (!challenge) {
    return (
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Open Makbots</h2>
        <p className="t-body text-g-3">
          This link is missing its sign-in code. Start again from the Makbots app: Continue in browser.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Open Makbots</h2>
        <p className="t-body text-g-3">
          {link ? (
            "Your browser asks to open Makbots. Once it does, you're signed in there, and you can close this tab."
          ) : email ? (
            <>
              Sign in to the Makbots app as <span className="t-body-strong text-g-1">{email}</span>.
            </>
          ) : (
            "Sign in to the Makbots app with this account."
          )}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        {link ? (
          <Button size="lg" variant="outline" className="h-10 w-full" nativeButton={false} render={<a href={link} />}>
            Open Makbots again
          </Button>
        ) : (
          <Button
            size="lg"
            className="h-10 w-full"
            disabled={handoff.isPending}
            onClick={() => handoff.mutate({ challenge })}
          >
            {handoff.isPending && <Spinner data-icon="inline-start" />}
            Open Makbots
          </Button>
        )}
        {handoff.error && <FieldError>{errorInfo(handoff.error).message}</FieldError>}
        {!link && (
          <Button
            variant="ghost"
            size="lg"
            className="h-10 w-full text-g-3"
            disabled={signOut.isPending}
            onClick={() => signOut.mutate()}
          >
            Use a different account
          </Button>
        )}
      </div>
    </div>
  )
}
