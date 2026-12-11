"use client"

import * as React from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckIcon, ExternalLinkIcon, KeyRoundIcon, MessageSquareIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { AppIcon } from "@/components/apps/apps-catalog"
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
import { QrCode } from "@/components/ui/qr-code"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, TelegramStatus } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const BOTFATHER = "https://t.me/BotFather"

/**
 * Setting up Telegram, in three steps: make your own bot with BotFather and
 * give its key here, with the agent that answers; pair your Telegram
 * account (open the link, press Start), so only you reach the agent; done.
 */
export function TelegramSetup() {
  const trpc = useTRPC()
  const { organisation, agents } = useWorkspace()
  const organisationId = organisation.id
  const status = useQuery({
    ...trpc.telegram.status.queryOptions({ organisationId }),
    // Waiting for the user to press Start in Telegram.
    refetchInterval: (query) => (query.state.data && !query.state.data.paired ? 3000 : false),
  })

  if (status.isPending) return <Skeleton className="h-72 w-full rounded-(--g-r-xl)" />
  const bot = status.data ?? null
  const step = !bot ? 1 : bot.paired ? 3 : 2
  const answering = bot?.agent ?? null

  return (
    <section className="flex flex-col gap-4" aria-labelledby="telegram-setup">
      <header className="flex items-center gap-3">
        <AppIcon appKey="telegram" tile className="size-9 [&_svg]:size-4.5" />
        <h2 id="telegram-setup" className="t-label text-g-1">
          {bot ? `${displayName(answering!.name)} on Telegram` : "Connect an agent to Telegram"}
        </h2>
      </header>

      <ol className="flex flex-col rounded-(--g-r-xl) bg-foreground/[0.03] p-4 ring-1 ring-border/60">
        <Step n={1} state={step === 1 ? "now" : "done"} title={bot ? `@${bot.botUsername}` : "Make your own Telegram agent"} line>
          {bot ? (
            <span className="t-side text-g-3">Your bot, answered by {displayName(bot.agent.name)}.</span>
          ) : (
            <span className="t-side text-g-3">About two minutes in Telegram.</span>
          )}
          {!bot && <ConnectForm organisationId={organisationId} agents={agents} />}
        </Step>
        <Step
          n={2}
          state={step === 2 ? "now" : step > 2 ? "done" : "later"}
          title="Pair your own account"
          line
        >
          <span className="t-side text-g-3">
            {bot?.paired
              ? `Paired with ${bot.pairedName ?? "your Telegram account"}.`
              : `Open the link and press Start, so only you reach ${answering ? displayName(answering.name) : "your agent"}.`}
          </span>
          {bot && !bot.paired && bot.pairLink && <Pair link={bot.pairLink} username={bot.botUsername} />}
        </Step>
        <Step n={3} state={step === 3 ? "done" : "later"} title="Done">
          <span className="t-side text-g-3">
            {answering ? displayName(answering.name) : "Your agent"} answers you on Telegram.
          </span>
        </Step>
      </ol>

      {bot && <Manage bot={bot} organisationId={organisationId} agents={agents} />}
    </section>
  )
}

/** One step: its number (a check once done), a line down to the next, and what it needs. */
export function Step({
  n,
  state,
  title,
  line = false,
  children,
}: {
  n: number
  state: "now" | "done" | "later"
  title: string
  line?: boolean
  children: React.ReactNode
}) {
  const fade = useAnimation("fade")
  return (
    <li className="relative flex gap-3.5 pb-5 last:pb-0">
      {line && <span aria-hidden="true" className="absolute top-9 bottom-1 left-4 w-px bg-border" />}
      <span
        key={state}
        {...fade}
        className={cn(
          "relative flex size-8 shrink-0 items-center justify-center rounded-[9px] t-label tabular-nums",
          state === "now" && "bg-primary text-primary-foreground shadow-xs",
          state === "done" && "bg-primary/10 text-primary",
          state === "later" && "bg-background text-g-2 ring-1 ring-border",
        )}
        aria-label={state === "done" ? `Step ${n}, done` : `Step ${n}`}
      >
        {state === "done" ? <CheckIcon className="size-4" /> : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-1.5">
        <span className={cn("t-label", state === "later" ? "text-g-2" : "text-g-1")}>{title}</span>
        {children}
      </div>
    </li>
  )
}

/** Step 1: how to make the bot, who answers, and its key. */
function ConnectForm({ organisationId, agents }: { organisationId: string; agents: Agent[] }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [agentId, setAgentId] = React.useState(agents[0]?.id ?? "")
  const [token, setToken] = React.useState("")
  const [error, setError] = React.useState<string>()
  const connect = useMutation(
    trpc.telegram.connect.mutationOptions({
      onSuccess: (status) => queryClient.setQueryData(trpc.telegram.status.queryKey({ organisationId }), status),
      onError: (e) => setError(errorInfo(e).fieldErrors?.token?.[0] ?? errorInfo(e).message),
    }),
  )
  const agent = agents.find((a) => a.id === agentId)

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(undefined)
    connect.mutate({
      organisationId,
      agentId,
      token: token.trim(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="mt-3 flex flex-col gap-4">
      <ul className="flex list-disc flex-col gap-1.5 pl-4 t-side text-g-2 marker:text-g-4">
        <li>
          Open BotFather in Telegram and send /newbot. Give it {agent ? `${displayName(agent.name)}'s` : "your agent's"} name and
          a username ending in bot.
        </li>
        <li>Paste the key BotFather gives you (it calls it a token) below.</li>
      </ul>
      <Button
        variant="secondary"
        size="sm"
        className="w-fit"
        nativeButton={false}
        render={<a href={BOTFATHER} target="_blank" rel="noreferrer" />}
      >
        Open BotFather
        <ExternalLinkIcon data-icon="inline-end" />
      </Button>

      <Field>
        <FieldLabel htmlFor="telegram-agent">Who answers</FieldLabel>
        <NativeSelect id="telegram-agent" className="w-full" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          {agents.map((a) => (
            <NativeSelectOption key={a.id} value={a.id}>
              {displayName(a.name)} · {a.role}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FieldDescription>The agent that answers you there. You can switch later.</FieldDescription>
      </Field>

      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="telegram-key">Key from BotFather</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <KeyRoundIcon />
          </InputGroupAddon>
          <InputGroupInput
            id="telegram-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="123456789:AAH…"
            value={token}
            onChange={(e) => {
              setToken(e.target.value)
              setError(undefined)
            }}
            aria-invalid={!!error}
          />
        </InputGroup>
        {error ? <FieldError>{error}</FieldError> : <FieldDescription>Encrypted when saved, and never shown again.</FieldDescription>}
      </Field>

      <div className="flex gap-2">
        <Button type="button" variant="secondary" nativeButton={false} render={<Link href="/apps" />}>
          Cancel
        </Button>
        <Button type="submit" disabled={!token.trim() || !agentId || connect.isPending}>
          {connect.isPending && <Spinner data-icon="inline-start" />}
          Connect Telegram
        </Button>
      </div>
    </form>
  )
}

/** Step 2: the pairing link, to open here or scan with the phone. */
function Pair({ link, username }: { link: string; username: string }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-4">
      <div className="rounded-xl bg-white p-2 shadow-xs ring-1 ring-black/5">
        <QrCode value={link} label={`Pairing link for @${username}`} className="size-28" />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <Button size="sm" className="w-fit" nativeButton={false} render={<a href={link} target="_blank" rel="noreferrer" />}>
          Open @{username}
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>
        <span className="flex items-center gap-2 t-meta text-g-3">
          <Spinner className="size-3.5" />
          Waiting for you to press Start…
        </span>
        <span className="t-meta text-g-4">Or scan it with your phone&apos;s camera.</span>
      </div>
    </div>
  )
}

/** Once connected: switch who answers, open it, or disconnect. */
function Manage({ bot, organisationId, agents }: { bot: TelegramStatus; organisationId: string; agents: Agent[] }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = trpc.telegram.status.queryKey({ organisationId })
  const setAgent = useMutation(
    trpc.telegram.setAgent.mutationOptions({
      onSuccess: (status) => {
        queryClient.setQueryData(key, status)
        toast.add({ title: `${displayName(status.agent.name)} answers on Telegram now`, type: "success" })
      },
      onError: (e) => toast.add({ title: "Couldn't switch agents", description: errorInfo(e).message, type: "error" }),
    }),
  )
  const disconnect = useMutation(
    trpc.telegram.disconnect.mutationOptions({
      onSuccess: () => {
        queryClient.setQueryData(key, null)
        toast.add({ title: "Telegram disconnected", type: "success" })
      },
      onError: (e) => toast.add({ title: "Couldn't disconnect", description: errorInfo(e).message, type: "error" }),
    }),
  )

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border/60 py-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor="telegram-switch" className="t-label text-g-1">
            Who answers
          </label>
          <span className="t-meta text-g-3">Switching starts a new chat with that agent.</span>
        </span>
        <NativeSelect
          id="telegram-switch"
          className="w-56"
          value={bot.agent.id}
          disabled={setAgent.isPending}
          onChange={(e) => setAgent.mutate({ organisationId, agentId: e.target.value })}
        >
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
          render={<a href={`https://t.me/${bot.botUsername}`} target="_blank" rel="noreferrer" />}
        >
          Open in Telegram
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={`/agents/${bot.agent.id}?c=${bot.conversationId}`} />}
        >
          <MessageSquareIcon data-icon="inline-start" />
          Its chat in Makbots
        </Button>
        <AlertDialog>
          <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="ml-auto" disabled={disconnect.isPending} />}>
            Disconnect
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Disconnect Telegram?</AlertDialogTitle>
              <AlertDialogDescription>
                @{bot.botUsername} stops answering. Its chat stays in Makbots, and you can connect it again with its key.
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
