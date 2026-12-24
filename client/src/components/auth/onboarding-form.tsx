"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import posthog from "posthog-js"

import { useSignOut } from "@/components/auth/use-sign-out"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/** After sign-up: name the organisation (organisations.create), then into the app. */
export function OnboardingForm() {
  const router = useRouter()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const signOut = useSignOut()
  const [name, setName] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  const create = useMutation(
    trpc.organisations.create.mutationOptions({
      onSuccess: async () => {
        posthog.capture("organisation_created", { source: "onboarding" })
        await queryClient.invalidateQueries(trpc.organisations.list.queryFilter())
        router.replace("/setup")
      },
    }),
  )

  const local = !name.trim() ? "Name your organisation." : name.trim().length > 200 ? "Keep it under 200 characters." : undefined
  const server = create.error ? errorInfo(create.error) : null
  const error = (touched ? local : undefined) ?? server?.fieldErrors.name?.[0] ?? server?.message

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (local) return
    create.mutate({ name })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="t-display-sm text-g-1">Name your organisation</h2>
        <p className="t-body text-g-3">Your 12 agents will work for it. You can change it later.</p>
      </div>

      <FieldGroup className="gap-3 sm:gap-4">
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="onboarding-name">Organisation name</FieldLabel>
          <Input
            id="onboarding-name"
            autoComplete="organization"
            placeholder="Acme Inc."
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              create.reset()
            }}
            aria-invalid={!!error}
            className="h-10"
            autoFocus
          />
          <FieldError>{error}</FieldError>
        </Field>
      </FieldGroup>

      <div className="flex flex-col gap-2">
        <Button type="submit" size="lg" className="h-10 w-full" disabled={create.isPending || create.isSuccess}>
          {(create.isPending || create.isSuccess) && <Spinner data-icon="inline-start" />}
          Create organisation
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
          Use a different account
        </Button>
      </div>
    </form>
  )
}
