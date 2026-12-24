"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import posthog from "posthog-js"

import { resetPostHogIdentity } from "@/components/auth/forget-local"
import { EMAIL, formatDate, initials } from "@/components/settings/format"
import { useMembers } from "@/components/settings/settings-context"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { PublicUser } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** GET/PATCH /auth/me, DELETE /auth/me. */
export function AccountSection({ me, organisationName }: { me: PublicUser; organisationName: string }) {
  return (
    <div className="flex flex-col gap-6">
      <ProfileCard me={me} />
      <DeleteAccountCard me={me} organisationName={organisationName} />
    </div>
  )
}

function ProfileCard({ me }: { me: PublicUser }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [name, setName] = React.useState(me.name ?? "")
  const [email, setEmail] = React.useState(me.email)
  const [error, setError] = React.useState<string>()
  const update = useMutation(trpc.auth.updateMe.mutationOptions())
  const saving = update.isPending
  const nameError = name.trim().length > 100 ? "Keep it under 100 characters." : undefined
  const emailError = !EMAIL.test(email.trim()) ? "Enter an email address like you@example.com." : undefined
  const dirty = name.trim() !== (me.name ?? "") || email.trim().toLowerCase() !== me.email

  function save(event: React.FormEvent) {
    event.preventDefault()
    if (!dirty || nameError || emailError) return
    setError(undefined)
    const nextEmail = email.trim().toLowerCase()
    update.mutate(
      { name: name.trim() || null, ...(nextEmail !== me.email && { email: nextEmail }) },
      {
        onSuccess: (saved) => {
          queryClient.setQueryData(trpc.auth.me.queryKey(), saved)
          toast.add({ title: "Profile saved", type: "success" })
        },
        onError: (e) => setError(errorInfo(e).message),
      },
    )
  }

  return (
    <form onSubmit={save} noValidate>
      <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Member since {formatDate(me.createdAt)}.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <Avatar className="size-12">
            <AvatarFallback className="t-title">{initials(me.name, me.email)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate t-label text-g-1">{me.name ?? me.email}</span>
            <span className="truncate t-meta text-g-3">{me.email}</span>
          </div>
        </div>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={nameError ? true : undefined}>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameError} />
            <FieldError>{nameError}</FieldError>
          </Field>
          <Field data-invalid={emailError ? true : undefined}>
            <FieldLabel htmlFor="email" className="flex items-center gap-2">
              Email
              {!me.emailVerifiedAt && <Badge variant="secondary">Not verified</Badge>}
            </FieldLabel>
            <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!emailError} />
            <FieldError>{emailError}</FieldError>
          </Field>
        </FieldGroup>
        {error && <FieldError>{error}</FieldError>}
      </CardContent>
      <CardFooter className="justify-end">
        <Button type="submit" disabled={!dirty || saving || !!nameError || !!emailError}>
          {saving && <Spinner data-icon="inline-start" />}
          Save changes
        </Button>
      </CardFooter>
      </Card>
    </form>
  )
}

/**
 * DELETE /auth/me. The backend refuses (409) while you're the last admin of
 * an organisation that has other members.
 */
function DeleteAccountCard({ me, organisationName }: { me: PublicUser; organisationName: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  const members = useMembers()
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState<string>()
  // Someone with an Altana wallet is told it stays theirs.
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const wallet = connections.data?.find((c) => c.provider === "altana")?.accountEmail
  const remove = useMutation(
    trpc.auth.deleteMe.mutationOptions({
      onSuccess: () => {
        // Before the reset, so it's still theirs.
        posthog.capture("account_deleted")
        resetPostHogIdentity()
        queryClient.clear()
        router.replace("/signin")
      },
      onError: (e) => setError(errorInfo(e).message),
    }),
  )
  const pending = remove.isPending
  const iAmAdmin = members.some((m) => m.user.id === me.id && m.role === "ADMIN")
  const otherAdmins = members.filter((m) => m.user.id !== me.id && m.role === "ADMIN").length
  const othersPresent = members.some((m) => m.user.id !== me.id)
  const blocked = iAmAdmin && othersPresent && otherAdmins === 0
  // An account that signs in only with Google has no password to confirm with.
  const askPassword = me.hasPassword !== false


  return (
    <Card className="ring-1 ring-destructive/20">
      <CardHeader>
        <CardTitle className="text-destructive">Delete account</CardTitle>
        <CardDescription>
          Removes your account and your memberships. Organisations where you&apos;re the only member are deleted
          too. This can&apos;t be undone.
        </CardDescription>
      </CardHeader>
      {blocked && (
        <CardContent className="t-side text-g-2">
          Make another member an admin of {organisationName} first.
        </CardContent>
      )}
      <CardFooter>
        <AlertDialog
          onOpenChange={() => {
            setPassword("")
            setError(undefined)
          }}
        >
          <AlertDialogTrigger render={<Button variant="destructive" disabled={blocked} />}>
            Delete my account
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                {askPassword ? "Enter your password to confirm. " : ""}This can&apos;t be undone.
              </AlertDialogDescription>
              {wallet && (
                <p className="t-side text-g-2">
                  Your wallet and its passkey stay yours. Move any money out first if you won&apos;t use it again; you
                  can delete the passkey from your password manager any time.
                </p>
              )}
            </AlertDialogHeader>
            {askPassword ? (
              <Field>
                <FieldLabel htmlFor="delete-password">Password</FieldLabel>
                <Input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                <FieldError>{error}</FieldError>
              </Field>
            ) : (
              error && <FieldError>{error}</FieldError>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>Keep my account</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={(event) => {
                  // Stays open until it's done, to show what went wrong.
                  event.preventDefault()
                  setError(undefined)
                  remove.mutate(askPassword ? { password } : {})
                }}
                disabled={(askPassword && !password) || pending}
              >
                {pending && <Spinner data-icon="inline-start" />}
                Delete account
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  )
}
