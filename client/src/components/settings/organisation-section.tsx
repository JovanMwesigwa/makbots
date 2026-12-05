"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

import { HTTP_URL, formatDate } from "@/components/settings/format"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { Organisation } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

const ABOUT_MAX = 10_000

/** PATCH /organisations/:id (ADMIN). Members see it read-only. */
export function OrganisationSection({
  organisation,
  canManage,
}: {
  organisation: Organisation
  canManage: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [name, setName] = React.useState(organisation.name)
  const [logoUrl, setLogoUrl] = React.useState(organisation.logoUrl ?? "")
  const [website, setWebsite] = React.useState(organisation.website ?? "")
  const [about, setAbout] = React.useState(organisation.about ?? "")
  const [error, setError] = React.useState<string>()
  const update = useMutation(trpc.organisations.update.mutationOptions())
  const saving = update.isPending

  const errors = {
    name: !name.trim() ? "Give the organisation a name." : name.trim().length > 200 ? "Keep it under 200 characters." : undefined,
    logoUrl: logoUrl.trim() && !HTTP_URL.test(logoUrl.trim()) ? "Use an http(s) link to an image." : undefined,
    website: website.trim() && !HTTP_URL.test(website.trim()) ? "Use an http(s) address, like https://example.com." : undefined,
    about: about.length > ABOUT_MAX ? `Keep it under ${ABOUT_MAX.toLocaleString()} characters.` : undefined,
  }
  const invalid = Object.values(errors).some(Boolean)
  // Empty optional fields are sent as null, which clears them.
  const next = {
    name: name.trim(),
    logoUrl: logoUrl.trim() || null,
    website: website.trim() || null,
    about: about.trim() || null,
  }
  const dirty =
    next.name !== organisation.name ||
    next.logoUrl !== organisation.logoUrl ||
    next.website !== organisation.website ||
    next.about !== organisation.about

  function save(event: React.FormEvent) {
    event.preventDefault()
    if (!dirty || invalid || !canManage) return
    setError(undefined)
    update.mutate(
      { organisationId: organisation.id, ...next },
      {
        onSuccess: async () => {
          // The workspace (and every page reading it) has the new details.
          await queryClient.invalidateQueries(trpc.workspace.get.queryFilter())
          await queryClient.invalidateQueries(trpc.organisations.list.queryFilter())
          toast.add({ title: "Organisation saved", type: "success" })
        },
        onError: (e) => setError(errorInfo(e).message),
      },
    )
  }

  return (
    <form onSubmit={save} noValidate>
      <Card>
        <CardHeader>
          <CardTitle>Organisation</CardTitle>
          <CardDescription>
            {canManage
              ? "Your agents use this to describe who they work for."
              : "Only admins can change these details."}{" "}
            Created {formatDate(organisation.createdAt)}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="flex items-center gap-4">
              <Avatar className="size-14 rounded-[30%] after:rounded-[30%]">
                {next.logoUrl && !errors.logoUrl && <AvatarImage src={next.logoUrl} alt="" className="rounded-[30%]" />}
                <AvatarFallback className="rounded-[30%] t-display-sm">{(name.trim() || "?").charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <Field className="flex-1" data-invalid={errors.logoUrl ? true : undefined}>
                <FieldLabel htmlFor="org-logo">Logo URL</FieldLabel>
                <Input id="org-logo" placeholder="https://…/logo.png" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} disabled={!canManage} aria-invalid={!!errors.logoUrl} />
                {errors.logoUrl ? <FieldError>{errors.logoUrl}</FieldError> : <FieldDescription>A square image works best.</FieldDescription>}
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={errors.name ? true : undefined}>
                <FieldLabel htmlFor="org-name">Name</FieldLabel>
                <Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!canManage} aria-invalid={!!errors.name} />
                <FieldError>{errors.name}</FieldError>
              </Field>
              <Field data-invalid={errors.website ? true : undefined}>
                <FieldLabel htmlFor="org-website">Website</FieldLabel>
                <Input id="org-website" placeholder="https://example.com" value={website} onChange={(e) => setWebsite(e.target.value)} disabled={!canManage} aria-invalid={!!errors.website} />
                <FieldError>{errors.website}</FieldError>
              </Field>
            </div>
            <Field data-invalid={errors.about ? true : undefined}>
              <FieldLabel htmlFor="org-about">About and instructions</FieldLabel>
              <Textarea
                id="org-about"
                rows={5}
                value={about}
                onChange={(e) => setAbout(e.target.value)}
                disabled={!canManage}
                aria-invalid={!!errors.about}
                placeholder="What the organisation does, and anything every agent should know."
              />
              {errors.about ? (
                <FieldError>{errors.about}</FieldError>
              ) : (
                <FieldDescription className="flex justify-between gap-3">
                  <span>Every agent reads this.</span>
                  <span className="tabular-nums">
                    {about.length.toLocaleString()} / {ABOUT_MAX.toLocaleString()}
                  </span>
                </FieldDescription>
              )}
            </Field>
          </FieldGroup>
          {error && <FieldError className="mt-4">{error}</FieldError>}
        </CardContent>
        {canManage && (
          <CardFooter className="justify-end">
            <Button type="submit" disabled={!dirty || invalid || saving}>
              {saving && <Spinner data-icon="inline-start" />}
              Save changes
            </Button>
          </CardFooter>
        )}
      </Card>
    </form>
  )
}
