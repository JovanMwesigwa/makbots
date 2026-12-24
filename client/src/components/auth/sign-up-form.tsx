"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import posthog from "posthog-js"

import { GoogleButton } from "@/components/auth/google-button"
import { PasswordField } from "@/components/auth/password-field"
import { useNext } from "@/components/auth/use-next"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Create an account: auth.register → session cookies → connect a model
 * provider (/setup) → the app. The backend creates the "Default"
 * organisation with its agents.
 */
export function SignUpForm() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  // Set when signing up for something (the desktop app): there after, and setup later.
  const { next, withNext } = useNext()
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  const register = useMutation(
    trpc.auth.register.mutationOptions({
      onSuccess: () => {
        posthog.capture("user_signed_up", { method: "password" })
        // A fresh account starts from an empty cache (see SignInForm).
        queryClient.clear()
        // A full page load (see SignInForm): the router's cache is from signed out.
        window.location.replace(next ?? "/setup")
      },
    }),
  )

  // Same rules as the backend's register DTO; server answers fill in the rest.
  const local = {
    email: !EMAIL.test(email.trim()) ? "Enter an email address like you@company.com." : undefined,
    password:
      password.length < 8 ? "Use at least 8 characters." : password.length > 256 ? "Keep it under 256 characters." : undefined,
    confirm: !confirm ? "Enter your password again." : confirm !== password ? "The passwords don't match." : undefined,
  }
  const server = register.error ? errorInfo(register.error) : null
  const emailError =
    (touched ? local.email : undefined) ??
    server?.fieldErrors.email?.[0] ??
    (server?.code === "CONFLICT" ? "That email already has an account. Sign in instead." : undefined)
  const passwordError =
    (touched ? local.password : undefined) ??
    server?.fieldErrors.password?.[0] ??
    (server && server.code !== "CONFLICT" && !server.fieldErrors.email ? server.message : undefined)

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (local.email || local.password || local.confirm) return
    register.mutate({ email, password })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Create your account</h2>
        <p className="t-body text-g-3">
          Have an account?{" "}
          <Link href={withNext("/signin")} className="t-body-strong text-(--g-accent-text) underline-offset-3 hover:underline">
            Sign in
          </Link>
        </p>
      </div>

      <GoogleButton />

      <FieldGroup className="gap-3 sm:gap-4">
        <Field data-invalid={emailError ? true : undefined}>
          <FieldLabel htmlFor="signup-email">Email</FieldLabel>
          <Input
            id="signup-email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              register.reset()
            }}
            aria-invalid={!!emailError}
            className="h-10"
          />
          <FieldError>{emailError}</FieldError>
        </Field>
        <PasswordField
          id="signup-password"
          value={password}
          onChange={(value) => {
            setPassword(value)
            register.reset()
          }}
          autoComplete="new-password"
          // A placeholder, not a hint line: both forms stay the same height.
          placeholder="At least 8 characters"
          error={passwordError}
        />
        <PasswordField
          id="signup-confirm"
          label="Confirm password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          placeholder="The same password again"
          error={touched ? local.confirm : undefined}
        />
      </FieldGroup>

      <Button type="submit" size="lg" className="h-10 w-full" disabled={register.isPending || register.isSuccess}>
        {(register.isPending || register.isSuccess) && <Spinner data-icon="inline-start" />}
        Create account
      </Button>
    </form>
  )
}
