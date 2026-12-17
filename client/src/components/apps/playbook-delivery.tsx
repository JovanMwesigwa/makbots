"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { PlusIcon, XIcon } from "lucide-react"

import { APPS, AppIcon } from "@/components/apps/apps-catalog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import type { Playbook, PlaybookStep, StepApp } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

const MAX_STEPS = 5

/** What happens after each report: the steps, in order. */
export type Delivery = PlaybookStep[]

export const deliveryOf = (playbook?: Pick<Playbook, "steps"> | null): Delivery => playbook?.steps ?? []

const appName = (key: string) => APPS.find((a) => a.key === key)?.name ?? key

/** Examples of what to ask, by app. */
const EXAMPLES: Record<string, string> = {
  gmail: "e.g. Email it to my accountant",
  slack: "e.g. Post it in #trading",
  linear: "e.g. Open an issue when ETH moves more than 5%",
  github: "e.g. Add it as a comment on the prices issue",
  google_calendar: "e.g. Add a reminder for tomorrow at 9 to look at it",
}

/** "Sent to your Telegram, then Koko uses Gmail to “email it…”": for the "Then" row of how it works. */
export function deliveryWords(steps: Delivery, agentName: string): string | null {
  const parts = steps.map((s) =>
    s.instruction.trim()
      ? `${agentName} uses ${appName(s.app)} to “${s.instruction.trim()}”`
      : `sent to your ${appName(s.app)}`,
  )
  if (!parts.length) return null
  const text = parts.join(", then ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The editable end of a playbook: steps after each report, each with any app
 * the user has connected. An app that can message them itself (their paired
 * Telegram or Slack) can just pass the report on; with the rest, the agent
 * is told what to do, and does it with that app's tools.
 */
export function DeliveryFields({
  organisationId,
  agentName,
  value,
  onChange,
}: {
  organisationId: string
  agentName: string
  value: Delivery
  onChange: (value: Delivery) => void
}) {
  const trpc = useTRPC()
  const apps = useQuery(trpc.playbooks.apps.queryOptions({ organisationId }))
  // Ready ones to add; the ones that tell you things (Telegram, Slack, email), to set up first.
  const ready = apps.data?.filter((a) => a.ready !== false) ?? []
  const toSetUp = apps.data?.filter((a) => a.ready === false) ?? []
  const infoOf = (key: string): StepApp =>
    apps.data?.find((a) => a.key === key) ?? { key, name: appName(key), direct: false, tools: true }
  const set = (i: number, step: PlaybookStep) => onChange(value.map((s, j) => (j === i ? step : s)))

  return (
    <div className="flex flex-col">
      {value.length > 0 && (
        <ol className="flex flex-col divide-y divide-(--g-line)">
          {value.map((step, i) => {
            const app = infoOf(step.app)
            const id = `playbook-step-${i}`
            return (
              <li key={i} className="flex flex-col gap-2 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-4 text-right t-meta text-g-4 tabular-nums">{i + 1}</span>
                  <AppIcon appKey={step.app} className="size-5 rounded-[5px]" />
                  <label htmlFor={app.tools ? id : undefined} className="min-w-0 flex-1 truncate t-label text-g-1">
                    {app.name}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove the ${app.name} step`}
                    onClick={() => onChange(value.filter((_, j) => j !== i))}
                  >
                    <XIcon />
                  </Button>
                </div>
                <div className="pl-[2.875rem]">
                  {app.tools ? (
                    <>
                      <Textarea
                        id={id}
                        rows={2}
                        maxLength={500}
                        placeholder={EXAMPLES[step.app] ?? `What ${agentName} does with ${app.name}`}
                        value={step.instruction}
                        onChange={(e) => set(i, { ...step, instruction: e.target.value })}
                      />
                      <p className="mt-1 t-meta text-g-3">
                        {app.direct
                          ? `Leave it empty to just send you the report on ${app.name}.`
                          : `${agentName} does it with ${app.name}, asking first where it needs your OK.`}
                      </p>
                    </>
                  ) : (
                    <p className="t-meta text-g-3">Sends you the report on {app.name}, as it is.</p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={value.length >= MAX_STEPS}
            render={<Button type="button" variant="secondary" size="sm" />}
          >
            <PlusIcon data-icon="inline-start" />
            Add step
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {apps.isPending && (
              <div className="flex items-center gap-2 px-2 py-1.5 t-meta text-g-3">
                <Spinner /> Loading your apps
              </div>
            )}
            {apps.data && ready.length === 0 && (
              <p className="px-2 py-1.5 t-meta text-g-3">No apps set up yet.</p>
            )}
            {ready.map((app) => (
              <DropdownMenuItem key={app.key} onClick={() => onChange([...value, { app: app.key, instruction: "" }])}>
                <AppIcon appKey={app.key} className="size-4 rounded-[4px]" />
                {app.name}
              </DropdownMenuItem>
            ))}
            {toSetUp.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Set up first</DropdownMenuLabel>
                  {toSetUp.map((app) => (
                    <DropdownMenuItem key={app.key} render={<Link href={`/apps/${app.key}`} />}>
                      <AppIcon appKey={app.key} className="size-4 rounded-[4px] opacity-70" />
                      <span className="flex-1 text-g-2">{app.name}</span>
                      <span className="t-meta text-g-3">Set up</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/apps" />}>
              <PlusIcon />
              Connect another app
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="t-meta text-g-3">
          {value.length === 0
            ? "Nothing yet: the report stays in its chat."
            : value.length >= MAX_STEPS
              ? `Up to ${MAX_STEPS} steps.`
              : "Done in order, after every report."}
        </span>
      </div>
    </div>
  )
}
