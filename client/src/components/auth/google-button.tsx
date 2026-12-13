"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"

/** /signin?error= codes from the Google callback (src/server/google-sign-in.ts). */
const ERRORS: Record<string, string> = {
  google: "Google sign-in didn't go through. Try again.",
  google_unavailable: "Sign in with Google isn't available right now. Use your email and password.",
  google_linked: "This email is already linked to a different Google account.",
  google_unverified: "Your Google account's email isn't verified, so it can't sign in here.",
}

/** Google's "G", as its sign-in branding asks. */
function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="size-4">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/**
 * "Continue with Google", above the email form, with an "or" under it. The
 * browser goes to /api/auth/google, which sends it to Google and back; a
 * failure comes back as /signin?error=, shown here.
 */
export function GoogleButton() {
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string>()
  const [href, setHref] = React.useState("/api/auth/google")
  // The desktop app opened Google in the browser instead (it says so with this event).
  const [inBrowser, setInBrowser] = React.useState(false)

  React.useEffect(() => {
    // Read once from the address: the page renders without it on the server.
    const params = new URLSearchParams(window.location.search)
    const code = params.get("error")
    const next = params.get("next")
    /* eslint-disable react-hooks/set-state-in-effect */
    if (code && ERRORS[code]) setError(ERRORS[code])
    if (next) setHref(`/api/auth/google?next=${encodeURIComponent(next)}`)
    /* eslint-enable react-hooks/set-state-in-effect */
    // Coming back with Back after leaving for Google: ready again.
    const reset = (event: PageTransitionEvent) => event.persisted && setPending(false)
    const opened = () => {
      setPending(false)
      setInBrowser(true)
    }
    window.addEventListener("pageshow", reset)
    window.addEventListener("makbots:google-in-browser", opened)
    return () => {
      window.removeEventListener("pageshow", reset)
      window.removeEventListener("makbots:google-in-browser", opened)
    }
  }, [])


  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-2">
        {/* A plain link: the route answers with a redirect to Google, so it needs a full page load. */}
        <Button
          variant="outline"
          size="lg"
          className="h-10 w-full"
          nativeButton={false}
          render={<a href={href} aria-disabled={pending || undefined} />}
          onClick={(event) => {
            if (pending) return event.preventDefault()
            setPending(true)
            setError(undefined)
            setInBrowser(false)
          }}
        >
          {pending ? <Spinner data-icon="inline-start" /> : <GoogleLogo />}
          Continue with Google
        </Button>
        {error && <FieldError>{error}</FieldError>}
        {inBrowser && !error && (
          <p className="t-meta text-g-3" role="status">
            Finish signing in with Google in your browser. Makbots opens again when you&apos;re done.
          </p>
        )}
      </div>
      {/* Hairlines, not a label on a solid patch: the card behind is glass. */}
      <div className="flex items-center gap-3 t-meta text-g-4" aria-hidden="true">
        <span className="h-px flex-1 bg-(--g-line-2)" />
        or
        <span className="h-px flex-1 bg-(--g-line-2)" />
      </div>
    </div>
  )
}
