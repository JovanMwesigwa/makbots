"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import posthog from "posthog-js"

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
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorInfo } from "@/lib/api/errors"
import type { Member, OrganisationRole } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

const ROLES = [
  { value: "MEMBER", label: "Member" },
  { value: "ADMIN", label: "Admin" },
] as const

const LAST_ADMIN = "An organisation must keep at least one admin."

/**
 * GET/POST /organisations/:id/members, PATCH/DELETE …/members/:userId.
 * ADMINs manage everyone; anyone can leave; the last admin can't go.
 */
export function MembersSection({
  organisationId,
  meId,
  canManage,
}: {
  organisationId: string
  meId: string
  canManage: boolean
}) {
  const members = useMembers()
  const admins = members.filter((m) => m.role === "ADMIN").length

  return (
    <div className="flex flex-col gap-6">
      {canManage && <AddMemberCard organisationId={organisationId} />}
      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            {members.length === 1 ? "1 person" : `${members.length} people`} · admins manage the organisation, its agents and its members.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="hidden sm:table-cell">Joined</TableHead>
                <TableHead className="pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((member) => {
                const isMe = member.user.id === meId
                const lastAdmin = member.role === "ADMIN" && admins === 1
                return (
                  <TableRow key={member.user.id}>
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <Avatar className="size-8">
                          <AvatarFallback>{initials(member.user.name, member.user.email)}</AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-1.5 truncate t-label text-g-1">
                            {member.user.name ?? member.user.email}
                            {isMe && <Badge variant="secondary">You</Badge>}
                          </span>
                          {member.user.name && <span className="truncate t-meta text-g-3">{member.user.email}</span>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <RoleSelect
                        organisationId={organisationId}
                        member={member}
                        disabled={!canManage || lastAdmin}
                        disabledReason={lastAdmin ? LAST_ADMIN : undefined}
                      />
                    </TableCell>
                    <TableCell className="hidden t-side text-g-3 sm:table-cell">{formatDate(member.createdAt)}</TableCell>
                    <TableCell className="pr-6 text-right">
                      {(canManage || isMe) && (
                        <RemoveMember
                          organisationId={organisationId}
                          member={member}
                          isMe={isMe}
                          blockedReason={lastAdmin ? LAST_ADMIN : undefined}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

/** The members list, read again after a change. */
function useRefreshMembers(organisationId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries(trpc.organisations.members.queryFilter({ organisationId }))
}

function AddMemberCard({ organisationId }: { organisationId: string }) {
  const trpc = useTRPC()
  const refresh = useRefreshMembers(organisationId)
  const [email, setEmail] = React.useState("")
  const [role, setRole] = React.useState<OrganisationRole>("MEMBER")
  const [error, setError] = React.useState<string>()
  const add = useMutation(trpc.organisations.addMember.mutationOptions())
  const pending = add.isPending

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const address = email.trim().toLowerCase()
    if (!EMAIL.test(address)) return setError("Enter an email address like you@example.com.")
    setError(undefined)
    add.mutate(
      { organisationId, email: address, role },
      {
        onSuccess: async (member) => {
          posthog.capture("organisation_member_added", { member_role: member.role })
          await refresh()
          setEmail("")
          toast.add({
            title: `${member.user.name ?? member.user.email} joined as ${member.role === "ADMIN" ? "an admin" : "a member"}`,
            type: "success",
          })
        },
        onError: (e) => setError(errorInfo(e).message),
      },
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a member</CardTitle>
        <CardDescription>They need a Makbots account first.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <Field className="flex-1" data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="member-email" className="sr-only">
              Email
            </FieldLabel>
            <Input
              id="member-email"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setError(undefined)
              }}
              aria-invalid={!!error}
            />
            <FieldError>{error}</FieldError>
          </Field>
          <Select items={ROLES} value={role} onValueChange={(value) => setRole(value as OrganisationRole)}>
            <SelectTrigger className="sm:w-32" aria-label="Role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {ROLES.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button type="submit" disabled={!email.trim() || pending}>
            {pending && <Spinner data-icon="inline-start" />}
            Add member
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

function RoleSelect({
  organisationId,
  member,
  disabled,
  disabledReason,
}: {
  organisationId: string
  member: Member
  disabled: boolean
  disabledReason?: string
}) {
  const trpc = useTRPC()
  const refresh = useRefreshMembers(organisationId)
  const changeRole = useMutation(trpc.organisations.changeRole.mutationOptions())
  function change(value: unknown) {
    const role = value as OrganisationRole
    if (role === member.role) return
    changeRole.mutate(
      { organisationId, userId: member.user.id, role },
      {
        onSuccess: async () => {
          await refresh()
          toast.add({
            title: `${member.user.name ?? member.user.email} is now ${role === "ADMIN" ? "an admin" : "a member"}`,
            type: "success",
          })
        },
        onError: (e) => toast.add({ title: "Couldn't change their role", description: errorInfo(e).message, type: "error" }),
      },
    )
  }

  const select = (
    <Select items={ROLES} value={member.role} onValueChange={change} disabled={disabled || changeRole.isPending}>
      <SelectTrigger size="sm" className="w-28" aria-label={`Role for ${member.user.name ?? member.user.email}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {ROLES.map((r) => (
            <SelectItem key={r.value} value={r.value}>
              {r.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
  if (!disabledReason) return select
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>{select}</TooltipTrigger>
      <TooltipContent>{disabledReason}</TooltipContent>
    </Tooltip>
  )
}

function RemoveMember({
  organisationId,
  member,
  isMe,
  blockedReason,
}: {
  organisationId: string
  member: Member
  isMe: boolean
  blockedReason?: string
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  const refresh = useRefreshMembers(organisationId)
  const remove = useMutation(trpc.organisations.removeMember.mutationOptions())
  const label = member.user.name ?? member.user.email
  function confirm() {
    remove.mutate(
      { organisationId, userId: member.user.id },
      {
        onSuccess: async () => {
          toast.add({ title: isMe ? "You left the organisation" : `${label} was removed`, type: "success" })
          if (!isMe) return void (await refresh())
          // Left it: on to another organisation, or to making one.
          await queryClient.invalidateQueries()
          router.replace("/")
        },
        onError: (e) =>
          toast.add({ title: isMe ? "Couldn't leave" : `Couldn't remove ${label}`, description: errorInfo(e).message, type: "error" }),
      },
    )
  }

  const trigger = (
    <AlertDialogTrigger render={<Button variant="ghost" size="sm" disabled={!!blockedReason} />}>
      {isMe ? "Leave" : "Remove"}
    </AlertDialogTrigger>
  )

  return (
    <AlertDialog>
      {blockedReason ? (
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" />}>{trigger}</TooltipTrigger>
          <TooltipContent>{blockedReason}</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{isMe ? "Leave this organisation?" : `Remove ${label}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {isMe
              ? "You'll lose access to its agents and conversations until an admin adds you back."
              : "They'll lose access to its agents and conversations. You can add them back later."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm} disabled={remove.isPending}>
            {isMe ? "Leave" : "Remove"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
