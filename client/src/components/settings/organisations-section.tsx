"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import posthog from "posthog-js"

import { useWorkspace } from "@/components/agents/use-workspace"
import { SettingsGroup } from "@/components/settings/ai-section"
import { formatDate } from "@/components/settings/format"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * Settings → Organisations: the user's organisations (organisations.list),
 * switching the active one (organisations.switch) and creating another
 * (organisations.create, which also makes it active).
 */
export function OrganisationsSection() {
  const trpc = useTRPC()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { organisation: current } = useWorkspace()
  const { data: organisations } = useSuspenseQuery(trpc.organisations.list.queryOptions())

  /** After a switch: refetch everything for the new organisation, then go to its first agent. */
  async function openActive(name: string) {
    await queryClient.invalidateQueries()
    router.push("/")
    router.refresh()
    toast.add({ title: `Switched to ${name}`, type: "success" })
  }

  const switchTo = useMutation(trpc.organisations.switch.mutationOptions({ onSuccess: (org) => openActive(org.name) }))

  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup title="Your organisations" footnote="Your agents, members and AI keys belong to the organisation you're in.">
        {organisations.map((org, index) => {
          const isCurrent = org.id === current.id
          const switching = switchTo.isPending && switchTo.variables?.organisationId === org.id
          return (
            <React.Fragment key={org.id}>
              {index > 0 && <ItemSeparator />}
              <Item className="px-5 py-4">
                <ItemMedia>
                  <span
                    aria-hidden="true"
                    className="flex size-9 items-center justify-center rounded-[30%] bg-primary t-heading text-primary-foreground"
                  >
                    {org.name.charAt(0).toUpperCase()}
                  </span>
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{org.name}</ItemTitle>
                  <ItemDescription>
                    {org.role === "ADMIN" ? "Admin" : "Member"} · created {formatDate(org.createdAt)}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  {isCurrent ? (
                    <span className="status-pill" data-status="done">
                      <span className="status-dot" aria-hidden="true" />
                      Current
                    </span>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={switchTo.isPending}
                      onClick={() => switchTo.mutate({ organisationId: org.id })}
                    >
                      {switching && <Spinner data-icon="inline-start" />}
                      Switch
                    </Button>
                  )}
                </ItemActions>
              </Item>
            </React.Fragment>
          )
        })}
      </SettingsGroup>

      <NewOrganisation onCreated={openActive} />
    </div>
  )
}

function NewOrganisation({ onCreated }: { onCreated: (name: string) => Promise<void> }) {
  const trpc = useTRPC()
  const [name, setName] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  const create = useMutation(
    trpc.organisations.create.mutationOptions({
      onSuccess: (org) => {
        posthog.capture("organisation_created", { source: "settings" })
        return onCreated(org.name)
      },
    }),
  )

  const local = !name.trim() ? "Name the organisation." : name.trim().length > 200 ? "Keep it under 200 characters." : undefined
  const server = create.error ? errorInfo(create.error) : null
  const error = (touched ? local : undefined) ?? server?.fieldErrors.name?.[0] ?? server?.message

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (local) return
    create.mutate({ name })
  }

  return (
    <SettingsGroup title="New organisation" footnote="It comes with 12 agents, and you'll switch to it.">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
        <Field className="flex-1" data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="new-org-name" className="sr-only">
            Organisation name
          </FieldLabel>
          <Input
            id="new-org-name"
            placeholder="Acme Inc."
            autoComplete="organization"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              create.reset()
            }}
            aria-invalid={!!error}
          />
          <FieldError>{error}</FieldError>
        </Field>
        <Button type="submit" disabled={create.isPending || create.isSuccess}>
          {(create.isPending || create.isSuccess) && <Spinner data-icon="inline-start" />}
          Create organisation
        </Button>
      </form>
    </SettingsGroup>
  )
}
