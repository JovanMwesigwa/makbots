"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"

import { GoogleButton } from "@/components/auth/google-button"
import { PasswordField } from "@/components/auth/password-field"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Where to go after signing in: ?next= (same-site paths only), else home. */
function nextPath(fallback: string) {
  const next = new URLSearchParams(window.location.search).get("next")
  return next && next.startsWith("/") && !next.startsWith("//") ? next : fallback
}

/** Sign in: auth.login → session cookies → back to where you were (or onboarding). */
export function SignInForm() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  const login = useMutation(
    trpc.auth.login.mutationOptions({
      onSuccess: ({ hasOrganisation }) => {
        // Nothing cached from before (an expired session's errors, another account's data) survives signing in.
        queryClient.clear()
        // A full page load, not the router: its cache still holds the pages it
        // prefetched signed out, each a redirect to /signin.
        window.location.replace(hasOrganisation ? nextPath("/") : "/onboarding")
      },
    }),
  )

  const server = login.error ? errorInfo(login.error) : null
  const emailError =
    (touched && !EMAIL.test(email.trim()) ? "Enter the email you signed up with." : undefined) ??
    server?.fieldErrors.email?.[0]
  const passwordError =
    (touched && !password ? "Enter your password." : undefined) ??
    server?.fieldErrors.password?.[0] ??
    (server && !server.fieldErrors.email ? server.message : undefined)

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (!EMAIL.test(email.trim()) || !password) return
    login.mutate({ email, password })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Sign in</h2>
        <p className="t-body text-g-3">
          New to Makbots?{" "}
          <Link href="/signup" className="t-body-strong text-(--g-accent-text) underline-offset-3 hover:underline">
            Create an account
          </Link>
        </p>
      </div>

      <GoogleButton />

      <FieldGroup className="gap-3 sm:gap-4">
        <Field data-invalid={emailError ? true : undefined}>
          <FieldLabel htmlFor="signin-email">Email</FieldLabel>
          <Input
            id="signin-email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              login.reset()
            }}
            aria-invalid={!!emailError}
            className="h-10"
          />
          <FieldError>{emailError}</FieldError>
        </Field>
        <PasswordField
          id="signin-password"
          value={password}
          onChange={(value) => {
            setPassword(value)
            login.reset()
          }}
          autoComplete="current-password"
          error={passwordError}
        />
      </FieldGroup>

      <Button type="submit" size="lg" className="h-10 w-full" disabled={login.isPending || login.isSuccess}>
        {(login.isPending || login.isSuccess) && <Spinner data-icon="inline-start" />}
        Sign in
      </Button>
    </form>
  )
}
