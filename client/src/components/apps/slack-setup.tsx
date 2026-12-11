"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CopyIcon, ExternalLinkIcon, KeyRoundIcon, MessageSquareIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { AppIcon } from "@/components/apps/apps-catalog"
import { Step } from "@/components/apps/telegram-setup"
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
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, SlackStatus } from "@/lib/api/types"
import { slackManifest } from "@/lib/slack-manifest"
import { useTRPC } from "@/trpc/client"

const SLACK_APPS = "https://api.slack.com/apps?new_app=1"

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: `${what} copied`, type: "success" })
  } catch {
    toast.add({ title: `Couldn't copy the ${what.toLowerCase()}`, type: "error" })
  }
}

/**
 * Setting up Slack with the user's own Slack app, in three steps: make it
 * from Makbots' setup file and paste its two keys, with the agent that
 * answers; pair your own Slack account by sending it a code; done. Makbots
 * holds no Slack app of its own.
 */
export function SlackSetup() {
  const trpc = useTRPC()
  const { organisation, agents } = useWorkspace()
  const organisationId = organisation.id
  const status = useQuery({
    ...trpc.slack.status.queryOptions({ organisationId }),
    // Waiting for the user to send the code in Slack.
    refetchInterval: (query) => (query.state.data && !query.state.data.paired ? 3000 : false),
  })

  if (status.isPending) return <Skeleton className="h-72 w-full rounded-(--g-r-xl)" />
  const app = status.data ?? null
  const step = !app ? 1 : app.paired ? 3 : 2
  const answering = app?.agent ?? null

  return (
    <section className="flex flex-col gap-4" aria-labelledby="slack-setup">
      <header className="flex items-center gap-3">
        <AppIcon appKey="slack" tile className="size-9 [&_svg]:size-4.5" />
        <h2 id="slack-setup" className="t-label text-g-1">
          {app ? `${displayName(answering!.name)} in Slack` : "Connect an agent to Slack"}
        </h2>
      </header>

      <ol className="flex flex-col rounded-(--g-r-xl) bg-foreground/[0.03] p-4 ring-1 ring-border/60">
        <Step n={1} state={step === 1 ? "now" : "done"} title={app ? app.botName : "Make your own Slack agent"} line>
          <span className="t-side text-g-3">
            {app ? `Your app in ${app.workspace}, answered by ${displayName(app.agent.name)}.` : "5 steps in Slack."}
          </span>
          {!app && <ConnectForm organisationId={organisationId} agents={agents} />}
        </Step>
        <Step n={2} state={step === 2 ? "now" : step > 2 ? "done" : "later"} title="Pair your own account" line>
          <span className="t-side text-g-3">
            {app?.paired
              ? `Paired with ${app.pairedName ?? "your Slack account"}.`
              : `Send a code from your own account, so only you reach ${answering ? displayName(answering.name) : "your agent"}.`}
          </span>
          {app && !app.paired && app.pairCode && <Pair app={app} />}
        </Step>
        <Step n={3} state={step === 3 ? "done" : "later"} title="Done">
          <span className="t-side text-g-3">
            {answering ? displayName(answering.name) : "Your agent"} answers you on Slack: message it, or @mention it in a
            channel.
          </span>
        </Step>
      </ol>

      {app && <Manage app={app} organisationId={organisationId} agents={agents} />}
    </section>
  )
}

/** Step 1: how to make the app, who answers, and its two keys. */
function ConnectForm({ organisationId, agents }: { organisationId: string; agents: Agent[] }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [agentId, setAgentId] = React.useState(agents[0]?.id ?? "")
  const [botToken, setBotToken] = React.useState("")
  const [appToken, setAppToken] = React.useState("")
  const [showManifest, setShowManifest] = React.useState(false)
  const [error, setError] = React.useState<{ field?: "bot" | "app"; message: string }>()
  const connect = useMutation(
    trpc.slack.connect.mutationOptions({
      onSuccess: (status) => {
        queryClient.setQueryData(trpc.slack.status.queryKey({ organisationId }), status)
        void queryClient.invalidateQueries({ queryKey: trpc.integrations.list.queryKey() })
      },
      onError: (e) => {
        const info = errorInfo(e)
        const bot = info.fieldErrors?.botToken?.[0]
        const app = info.fieldErrors?.appToken?.[0]
        if (bot) setError({ field: "bot", message: bot })
        else if (app) setError({ field: "app", message: app })
        else
          setError({
            field: /connection key/i.test(info.message) ? "app" : /bot key/i.test(info.message) ? "bot" : undefined,
            message: info.message,
          })
      },
    }),
  )
  const agent = agents.find((a) => a.id === agentId)
  const manifest = slackManifest(agent ? displayName(agent.name) : "Agent", agent?.role)
  const name = agent ? displayName(agent.name) : "your agent"

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(undefined)
    connect.mutate({
      organisationId,
      agentId,
      botToken: botToken.trim(),
      appToken: appToken.trim(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="mt-3 flex flex-col gap-4">
      <ul className="flex list-disc flex-col gap-1.5 pl-4 t-side text-g-2 marker:text-g-4">
        <li>
          Open Slack&apos;s app page, choose &quot;Create New App&quot; › &quot;From a manifest&quot;, pick your workspace and
          paste {name}&apos;s setup file from below. It fills in every setting.
        </li>
        <li>Choose &quot;Install App&quot; › &quot;Install to Workspace&quot; › &quot;Allow&quot;.</li>
        <li>Copy the key that starts with xoxb- (&quot;Bot User OAuth Token&quot;) into Bot key below.</li>
        <li>
          Open &quot;Basic Information&quot; › &quot;App-Level Tokens&quot; › &quot;Generate Token&quot;. Name it {name}, add
          connections:write, generate, and paste the key that starts with xapp- into Connection key below.
        </li>
        <li>Press Connect, then message {name} in Slack (Apps › {name}) with the pairing code Makbots shows.</li>
      </ul>
      <Button
        variant="secondary"
        size="sm"
        className="w-fit"
        nativeButton={false}
        render={<a href={SLACK_APPS} target="_blank" rel="noreferrer" />}
      >
        Open Slack apps
        <ExternalLinkIcon data-icon="inline-end" />
      </Button>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 t-label text-g-1">Setup file (Slack calls it a manifest)</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => setShowManifest((v) => !v)}>
            {showManifest ? "Hide" : "Show"}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void copy(manifest, "Setup file")}>
            <CopyIcon data-icon="inline-start" />
            Copy
          </Button>
        </div>
        {showManifest && (
          <pre className="max-h-64 overflow-auto rounded-lg bg-background p-3 font-mono text-[12px] leading-relaxed text-g-2 ring-1 ring-border/60">
            {manifest}
          </pre>
        )}
      </div>

      <Field>
        <FieldLabel htmlFor="slack-agent">Who answers</FieldLabel>
        <NativeSelect id="slack-agent" className="w-full" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          {agents.map((a) => (
            <NativeSelectOption key={a.id} value={a.id}>
              {displayName(a.name)} · {a.role}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FieldDescription>Pick the agent people reach on this app. You can switch later.</FieldDescription>
      </Field>

      <Field data-invalid={error?.field === "bot" ? true : undefined}>
        <FieldLabel htmlFor="slack-bot-key">Bot key (Bot User OAuth Token)</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <KeyRoundIcon />
          </InputGroupAddon>
          <InputGroupInput
            id="slack-bot-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="xoxb-…"
            value={botToken}
            onChange={(e) => {
              setBotToken(e.target.value)
              setError(undefined)
            }}
            aria-invalid={error?.field === "bot"}
          />
        </InputGroup>
        {error?.field === "bot" && <FieldError>{error.message}</FieldError>}
      </Field>

      <Field data-invalid={error?.field === "app" ? true : undefined}>
        <FieldLabel htmlFor="slack-app-key">Connection key (App-Level Token)</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <KeyRoundIcon />
          </InputGroupAddon>
          <InputGroupInput
            id="slack-app-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="xapp-…"
            value={appToken}
            onChange={(e) => {
              setAppToken(e.target.value)
              setError(undefined)
            }}
            aria-invalid={error?.field === "app"}
          />
        </InputGroup>
        {error && error.field !== "bot" ? (
          <FieldError>{error.message}</FieldError>
        ) : (
          !error && (
            <FieldDescription>Encrypted when saved, and never shown again.</FieldDescription>
          )
        )}
      </Field>

      <div className="flex gap-2">
        <Button type="button" variant="secondary" nativeButton={false} render={<Link href="/apps" />}>
          Cancel
        </Button>
        <Button type="submit" disabled={!botToken.trim() || !appToken.trim() || !agentId || connect.isPending}>
          {connect.isPending && <Spinner data-icon="inline-start" />}
          Connect Slack
        </Button>
      </div>
    </form>
  )
}

/** Step 2: the code to send the app from the user's own account. */
function Pair({ app }: { app: SlackStatus }) {
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-lg bg-background px-3 py-1.5 font-mono t-label tracking-[0.2em] text-g-1 ring-1 ring-border/60">
          {app.pairCode}
        </span>
        <Button type="button" variant="secondary" size="sm" onClick={() => void copy(app.pairCode!, "Code")}>
          <CopyIcon data-icon="inline-start" />
          Copy
        </Button>
        <Button size="sm" nativeButton={false} render={<a href={app.openLink} target="_blank" rel="noreferrer" />}>
          Open {app.botName} in Slack
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>
      </div>
      <span className="flex items-center gap-2 t-meta text-g-3">
        <Spinner className="size-3.5" />
        Waiting for you to send it from your own account…
      </span>
    </div>
  )
}

/** Once connected: switch who answers, open it, or disconnect. */
function Manage({ app, organisationId, agents }: { app: SlackStatus; organisationId: string; agents: Agent[] }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = trpc.slack.status.queryKey({ organisationId })
  const setAgent = useMutation(
    trpc.slack.setAgent.mutationOptions({
      onSuccess: (status) => {
        queryClient.setQueryData(key, status)
        toast.add({ title: `${displayName(status.agent.name)} answers on Slack now`, type: "success" })
      },
      onError: (e) => toast.add({ title: "Couldn't switch agents", description: errorInfo(e).message, type: "error" }),
    }),
  )
  const disconnect = useMutation(
    trpc.slack.disconnect.mutationOptions({
      onSuccess: () => {
        queryClient.setQueryData(key, null)
        void queryClient.invalidateQueries({ queryKey: trpc.integrations.list.queryKey() })
        toast.add({ title: "Slack disconnected", type: "success" })
      },
      onError: (e) => toast.add({ title: "Couldn't disconnect", description: errorInfo(e).message, type: "error" }),
    }),
  )

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border/60 py-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor="slack-switch" className="t-label text-g-1">
            Who answers
          </label>
          <span className="t-meta text-g-3">Switching starts a new chat with that agent.</span>
        </span>
        <NativeSelect
          id="slack-switch"
          className="w-56"
          value={app.elsewhere ? "" : app.agent.id}
          disabled={setAgent.isPending}
          onChange={(e) => setAgent.mutate({ organisationId, agentId: e.target.value })}
        >
          {app.elsewhere && <NativeSelectOption value="">{displayName(app.agent.name)} (another workspace)</NativeSelectOption>}
          {agents.map((a) => (
            <NativeSelectOption key={a.id} value={a.id}>
              {displayName(a.name)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-3">
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<a href={app.openLink} target="_blank" rel="noreferrer" />}
        >
          Open in Slack
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>
        {!app.elsewhere && (
          <Button
            variant="secondary"
            size="sm"
            nativeButton={false}
            render={<Link href={`/agents/${app.agent.id}?c=${app.conversationId}`} />}
          >
            <MessageSquareIcon data-icon="inline-start" />
            Its chat in Makbots
          </Button>
        )}
        <AlertDialog>
          <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="ml-auto" disabled={disconnect.isPending} />}>
            Disconnect
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Disconnect Slack?</AlertDialogTitle>
              <AlertDialogDescription>
                Makbots forgets {app.botName}&apos;s keys: it stops answering, and agents can&apos;t read or post in Slack.
                The app stays yours in Slack, and its chat stays in Makbots. You can connect it again with its keys.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => disconnect.mutate({ organisationId })}>
                Disconnect
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  )
}
