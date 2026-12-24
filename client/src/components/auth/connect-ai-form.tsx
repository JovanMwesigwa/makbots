"use client"

import * as React from "react"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpRightIcon, CheckIcon, ExternalLinkIcon, SearchIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { GEMINI_VIDEO, TutorialVideo } from "@/components/apps/tutorial-video"
import { ModelPicker, splitModelValue } from "@/components/settings/model-picker"
import { ProviderIcon } from "@/components/settings/provider-icon"
import { useProviderModels } from "@/components/settings/use-provider-models"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { AiProviderInfo } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

const shortName = (name: string) => name.replace(/ \(.*\)$/, "")

/** Gemini first: its free tier is the easiest way to start. */
const RECOMMENDED: AiProviderInfo["provider"] = "GOOGLE"

/** Providers with a walkthrough of getting a key: its steps, and the video beside them. */
const GUIDES: Partial<Record<AiProviderInfo["provider"], { video: string; title: string; steps: string[]; open: string }>> = {
  GOOGLE: {
    video: GEMINI_VIDEO,
    title: "How to get a Gemini API key",
    open: "Open Google AI Studio",
    steps: [
      "Sign in to Google AI Studio with your Google account (it's free).",
      "Click Create API key, then copy the key and paste it below.",
    ],
  },
}

/*
 * Setup's first two steps (see SetupFlow): connect model providers, as many
 * as you like (each provider is a row that opens to take its key; the
 * backend tries the key before saving it, and the first one also sets a
 * default model), then the default model every agent runs on.
 */

/* ---------- Step 1: providers ---------- */

export function ProvidersStep({ onContinue }: { onContinue: () => void }) {
  const trpc = useTRPC()
  const { settings } = useWorkspace()
  const { data: list } = useSuspenseQuery(trpc.ai.providers.queryOptions())
  const providers = React.useMemo(
    () => [...list].sort((a, b) => Number(b.provider === RECOMMENDED) - Number(a.provider === RECOMMENDED)),
    [list],
  )
  const [query, setQuery] = React.useState("")
  // One row open at a time; the first (Gemini) starts open, ready for its key.
  const [open, setOpen] = React.useState<string[]>([RECOMMENDED])
  // Gemini's walkthrough plays large on arriving here (once), while nothing's connected.
  const [intro, setIntro] = React.useState(true)

  const connected = settings.providers.filter((p) => p.keyConfigured)
  const keyHint = (provider: string) => settings.providers.find((p) => p.provider === provider && p.keyConfigured)?.keyHint
  const q = query.trim().toLowerCase()
  const shown = q ? providers.filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q)) : providers

  return (
    <div className="flex flex-col">
      {/* Title and Continue side by side, so moving on is always in sight. */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="t-display-sm text-g-1">Connect your AI</h1>
          <p className="t-body text-g-3">
            Your agents run on your own model providers. Connect one or more: open a provider and paste its API key.
          </p>
        </div>
        <Button size="lg" className="h-10 shrink-0 px-6" disabled={connected.length === 0} onClick={onContinue}>
          Continue
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
      <p className="mt-3 t-meta text-g-3" aria-live="polite">
        {connected.length === 0
          ? "Connect at least one provider to continue."
          : `${connected.length} connected: ${connected.map((p) => shortName(p.name)).join(", ")}`}
      </p>

      <InputGroup className="mt-6 h-10">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${providers.length} providers`}
          aria-label="Search providers"
        />
      </InputGroup>

      <Accordion multiple={false} value={open} onValueChange={(value) => setOpen(value as string[])} className="mt-3 -mx-2 w-auto">
        {shown.map((info) => (
          <ProviderRow
            key={info.provider}
            info={info}
            keyHint={keyHint(info.provider)}
            onSaved={() => setOpen([])}
            autoPlayVideo={intro && connected.length === 0}
            onVideoAutoPlayed={() => setIntro(false)}
          />
        ))}
      </Accordion>
      {shown.length === 0 && <p className="py-8 text-center t-body text-g-3">No provider matches “{query}”.</p>}
    </div>
  )
}

/** One provider: its name and status; open it to paste (or replace) its key. */
function ProviderRow({
  info,
  keyHint,
  onSaved,
  autoPlayVideo = false,
  onVideoAutoPlayed,
}: {
  info: AiProviderInfo
  keyHint: string | null | undefined
  onSaved: () => void
  /** Its walkthrough, if it has one, opens large as soon as it's shown. */
  autoPlayVideo?: boolean
  onVideoAutoPlayed?: () => void
}) {
  const guide = GUIDES[info.provider]
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation } = useWorkspace()
  const [key, setKey] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  const connected = !!keyHint
  const inputId = `onboarding-key-${info.provider}`

  const save = useMutation(
    trpc.settings.setKey.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries(trpc.workspace.get.queryFilter()),
          queryClient.invalidateQueries(trpc.settings.models.queryFilter()),
        ])
        toast.add({
          title: `${shortName(info.name)} connected`,
          description: connected ? "Your new key is saved." : "Your agents can run on it now.",
          type: "success",
        })
        setKey("")
        setTouched(false)
        onSaved()
      },
    }),
  )

  const trimmed = key.trim()
  const local = !trimmed
    ? "Paste your API key."
    : /\s/.test(trimmed)
      ? "Keys don't contain spaces."
      : trimmed.length < 8
        ? "That looks too short for an API key."
        : undefined
  const server = save.error ? errorInfo(save.error) : null
  const error = (touched ? local : undefined) ?? server?.fieldErrors.apiKey?.[0] ?? server?.message

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (local) return
    save.mutate({ organisationId: organisation.id, provider: info.provider, apiKey: trimmed })
  }

  return (
    <AccordionItem value={info.provider} data-provider-row data-connected={connected || undefined} className="border-border/60">
      <AccordionTrigger className="items-center gap-3.5 rounded-lg px-2 py-3.5 hover:bg-secondary/60 hover:no-underline">
        <ProviderIcon provider={info.provider} className="size-9" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate t-body-strong text-g-1">{info.name}</span>
            {info.provider === RECOMMENDED && (
              <Badge className="bg-primary/10 font-medium text-primary">Recommended for free tier</Badge>
            )}
          </span>
          <span className="truncate t-meta font-normal text-g-3">{info.description}</span>
        </span>
        {connected && (
          <span className="flex shrink-0 items-center gap-1 t-meta font-normal text-g-2">
            <CheckIcon className="size-4 text-primary" />
            Connected · {keyHint}
          </span>
        )}
      </AccordionTrigger>
      <AccordionContent className="px-2 pt-1 pb-5">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 sm:pl-[3.125rem]">
          {guide && (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
              <div className="flex min-w-0 flex-col gap-4">
                <ul className="flex list-disc flex-col gap-1.5 pl-4 t-side text-g-2 marker:text-g-4">
                  {guide.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-fit"
                  nativeButton={false}
                  render={<a href={info.apiKeysUrl} target="_blank" rel="noreferrer" />}
                >
                  {guide.open}
                  <ExternalLinkIcon data-icon="inline-end" />
                </Button>
              </div>
              {/* The steps as a video, beside them. */}
              <TutorialVideo id={guide.video} title={guide.title} autoOpen={autoPlayVideo} onAutoOpen={onVideoAutoPlayed} />
            </div>
          )}
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={inputId}>
              {connected ? `Replace your ${shortName(info.name)} key` : `${shortName(info.name)} API key`}
            </FieldLabel>
            <div className="flex gap-2">
              <Input
                id={inputId}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your key"
                value={key}
                onChange={(e) => {
                  setKey(e.target.value)
                  save.reset()
                }}
                aria-invalid={!!error}
                className="h-10"
              />
              <Button type="submit" className="h-10 shrink-0 px-5" disabled={save.isPending}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                {save.isPending ? "Checking…" : connected ? "Replace" : "Connect"}
              </Button>
            </div>
            {error ? (
              <FieldError>{error}</FieldError>
            ) : guide ? null : (
              <FieldDescription>
                <a href={info.apiKeysUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-3">
                  Get a key from {info.name}
                  <ArrowUpRightIcon className="size-3.5" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </FieldDescription>
            )}
          </Field>
        </form>
      </AccordionContent>
    </AccordionItem>
  )
}

/* ---------- Step 2: default model ---------- */

/**
 * The model every agent runs on, from any connected provider. Starts on the
 * default the backend picked when the first key was saved.
 */
export function ModelStep({ onBack, onDone }: { onBack: () => void; onDone: () => Promise<void> }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { organisation, settings, agents } = useWorkspace()
  const { data: lists, isPending } = useProviderModels()
  const initial =
    settings.defaultAiProvider && settings.defaultModel ? `${settings.defaultAiProvider}:${settings.defaultModel}` : null
  const [value, setValue] = React.useState<string | null>(initial)
  const firstListed = lists?.find((l) => l.models.length > 0)
  const chosen = value ?? (firstListed ? `${firstListed.provider}:${firstListed.models[0].id}` : null)

  const save = useMutation(
    trpc.settings.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.workspace.get.queryFilter())
        await onDone()
      },
    }),
  )

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!chosen) return
    const { provider, model } = splitModelValue(chosen)
    save.mutate({ organisationId: organisation.id, defaultAiProvider: provider, defaultModel: model })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="t-display-sm text-g-1">Choose your agents&apos; model</h1>
        <p className="t-body text-g-3">
          All {agents.length} agents will use this model. You can change it, or give one agent its own, any time in
          Settings → Models.
        </p>
      </div>
      <Field data-invalid={save.error ? true : undefined}>
        <FieldLabel htmlFor="onboarding-model">Default model</FieldLabel>
        <ModelPicker id="onboarding-model" className="h-10" value={chosen} onChange={setValue} lists={lists} loading={isPending} />
        <FieldError>{save.error ? errorInfo(save.error).message : undefined}</FieldError>
        {/* A connected key that stopped working lists no models: say why. */}
        {lists
          ?.filter((l) => l.error)
          .map((l) => (
            <FieldDescription key={l.provider} className="text-destructive">
              {shortName(l.name)}: {l.error}
            </FieldDescription>
          ))}
      </Field>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
        <Button type="button" variant="ghost" size="lg" className="h-10" onClick={onBack} disabled={save.isPending || save.isSuccess}>
          <ArrowLeftIcon data-icon="inline-start" />
          Back to providers
        </Button>
        <Button type="submit" size="lg" className="h-10 sm:px-6" disabled={!chosen || save.isPending || save.isSuccess}>
          {(save.isPending || save.isSuccess) && <Spinner data-icon="inline-start" />}
          Continue
          {!(save.isPending || save.isSuccess) && <ArrowRightIcon data-icon="inline-end" />}
        </Button>
      </div>
    </form>
  )
}
