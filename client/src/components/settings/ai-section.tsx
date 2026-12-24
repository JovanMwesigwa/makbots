"use client"

import * as React from "react"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { ArrowUpRightIcon, MoreHorizontalIcon, SearchIcon, Trash2Icon } from "lucide-react"
import posthog from "posthog-js"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { formatDate } from "@/components/settings/format"
import { ModelPicker, splitModelValue, USE_DEFAULT } from "@/components/settings/model-picker"
import { ProviderIcon } from "@/components/settings/provider-icon"
import { labelFor, useProviderModels } from "@/components/settings/use-provider-models"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item"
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
import { displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import type { AiProvider, AiProviderInfo } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/

/** Short provider name: "Anthropic (Claude)" → "Anthropic". */
const shortName = (name: string) => name.replace(/ \(.*\)$/, "")

/** After a settings change: the workspace (settings, agents) and the model lists are stale. */
function useRefresh() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return (opts: { models?: boolean } = {}) =>
    Promise.all([
      queryClient.invalidateQueries(trpc.workspace.get.queryFilter()),
      opts.models ? queryClient.invalidateQueries(trpc.settings.models.queryFilter()) : undefined,
    ])
}

/** Provider names and key links (trpc.ai.providers). */
function useProviderCatalog() {
  const trpc = useTRPC()
  const { data } = useSuspenseQuery(trpc.ai.providers.queryOptions())
  return (provider: AiProvider): AiProviderInfo => data.find((p) => p.provider === provider)!
}

/* ---------- AI accounts: provider keys ---------- */

/**
 * Settings → AI accounts: the organisation's provider keys
 * (PUT/DELETE /organisations/:id/settings/providers/:provider/key). Each
 * connected key shows how many models it can use, or why it can't.
 */
export function AiAccountsSection() {
  const { settings, role } = useWorkspace()
  const canManage = role === "ADMIN"
  const info = useProviderCatalog()
  const { data: lists, isPending } = useProviderModels()

  const connected = settings.providers.filter((p) => p.keyConfigured)
  const notConnected = settings.providers.filter((p) => !p.keyConfigured)
  const [query, setQuery] = React.useState("")
  const q = query.trim().toLowerCase()
  const shown = q
    ? notConnected.filter((p) => `${p.name} ${info(p.provider).description}`.toLowerCase().includes(q))
    : notConnected
  const agentsOn = (provider: AiProvider) => settings.agents.filter((a) => a.effectiveAiProvider === provider).length

  function modelsStatus(provider: AiProvider): React.ReactNode {
    if (isPending) return "checking models…"
    const list = lists?.find((l) => l.provider === provider)
    if (!list) return null
    if (list.error) return <span className="text-destructive">{list.error}</span>
    return `${list.models.length} ${list.models.length === 1 ? "model" : "models"}`
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup
        title="API keys"
        footnote="One key per provider. Keys are encrypted when saved and never shown again, only their last 4 characters."
      >
        {connected.length === 0 ? (
          <p className="px-4 py-5 t-side text-g-3">No keys yet. Connect a provider below so your agents can run.</p>
        ) : (
          connected.map((p, index) => {
            const used = agentsOn(p.provider)
            return (
              <React.Fragment key={p.provider}>
                {index > 0 && <ItemSeparator />}
                <Item className="px-4 py-3">
                  <ItemMedia>
                    <ProviderIcon provider={p.provider} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{shortName(p.name)} API key</ItemTitle>
                    <ItemDescription>
                      Key {p.keyHint}
                      {p.keyUpdatedAt && <> · added {formatDate(p.keyUpdatedAt)}</>} · used by {used}{" "}
                      {used === 1 ? "agent" : "agents"} · {modelsStatus(p.provider)}
                    </ItemDescription>
                  </ItemContent>
                  {canManage && (
                    <ItemActions>
                      <KeyDialog info={info(p.provider)} replacing />
                      <KeyMenu info={info(p.provider)} />
                    </ItemActions>
                  )}
                </Item>
              </React.Fragment>
            )
          })
        )}
      </SettingsGroup>

      {notConnected.length > 0 && (
        <SettingsGroup
          title="Connect more"
          action={
            notConnected.length > 5 && (
              <InputGroup className="h-8 w-56">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search providers"
                  aria-label="Search providers"
                />
              </InputGroup>
            )
          }
        >
          {shown.length === 0 && <p className="px-4 py-5 t-side text-g-3">No provider matches “{query}”.</p>}
          {shown.map((p, index) => (
            <React.Fragment key={p.provider}>
              {index > 0 && <ItemSeparator />}
              <Item className="px-4 py-3">
                <ItemMedia>
                  <ProviderIcon provider={p.provider} />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{p.name}</ItemTitle>
                  <ItemDescription>{info(p.provider).description}</ItemDescription>
                </ItemContent>
                {canManage && (
                  <ItemActions>
                    <KeyDialog info={info(p.provider)} />
                  </ItemActions>
                )}
              </Item>
            </React.Fragment>
          ))}
        </SettingsGroup>
      )}
    </div>
  )
}

/** A heading, then one raised card of rows, then an optional note. */
export function SettingsGroup({
  title,
  action,
  footnote,
  children,
}: {
  title: string
  /** Beside the heading, e.g. a search box. */
  action?: React.ReactNode
  footnote?: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 className="t-label text-g-1">{title}</h2>
        {action}
      </div>
      <Card className="gap-0 py-1">{children}</Card>
      {footnote && <p className="t-meta text-g-3">{footnote}</p>}
    </section>
  )
}

function KeyMenu({ info }: { info: AiProviderInfo }) {
  const [confirming, setConfirming] = React.useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${info.name} key options`} />}>
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
              <Trash2Icon />
              Remove key
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <RemoveKey info={info} open={confirming} onOpenChange={setConfirming} />
    </>
  )
}

function KeyDialog({ info, replacing = false }: { info: AiProviderInfo; replacing?: boolean }) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const { organisation } = useWorkspace()
  const [open, setOpen] = React.useState(false)
  const [key, setKey] = React.useState("")
  const save = useMutation(
    trpc.settings.setKey.mutationOptions({
      onSuccess: async (_settings, input) => {
        posthog.capture("ai_provider_connected", { provider: info.provider, source: "settings", replaced: replacing })
        await refresh({ models: true })
        setOpen(false)
        setKey("")
        toast.add({ title: `${info.name} connected`, description: `Key …${input.apiKey.trim().slice(-4)} saved.`, type: "success" })
      },
    }),
  )
  const trimmed = key.trim()
  const server = save.error ? errorInfo(save.error) : null
  const error =
    (trimmed && /\s/.test(trimmed)
      ? "Keys don't contain spaces."
      : trimmed && trimmed.length < 8
        ? "That looks too short for an API key."
        : undefined) ??
    server?.fieldErrors.apiKey?.[0] ??
    server?.message

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!trimmed || error) return
    save.mutate({ organisationId: organisation.id, provider: info.provider, apiKey: trimmed })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setKey("")
          save.reset()
        }
      }}
    >
      <DialogTrigger render={<Button variant={replacing ? "secondary" : "outline"} size="sm" />}>
        {replacing ? "Replace key" : "Connect"}
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{replacing ? `Replace your ${info.name} key` : `Connect ${info.name}`}</DialogTitle>
            <DialogDescription>
              Paste an API key from your {info.name} account. It&apos;s encrypted before it&apos;s stored, and the
              agents use it to call {info.name}.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={`key-${info.provider}`}>API key</FieldLabel>
              <Input
                id={`key-${info.provider}`}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your key"
                value={key}
                onChange={(e) => {
                  save.reset()
                  setKey(e.target.value)
                }}
                aria-invalid={!!error}
              />
              {error ? (
                <FieldError>{error}</FieldError>
              ) : (
                <FieldDescription>
                  <a href={info.apiKeysUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-3">
                    Get a key from {info.name}
                    <ArrowUpRightIcon className="size-3.5" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </FieldDescription>
              )}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={!trimmed || !!error || save.isPending}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Save key
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RemoveKey({
  info,
  open,
  onOpenChange,
}: {
  info: AiProviderInfo
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const { organisation } = useWorkspace()
  const remove = useMutation(
    trpc.settings.removeKey.mutationOptions({
      onSuccess: async () => {
        await refresh({ models: true })
        onOpenChange(false)
        toast.add({ title: `${info.name} key removed`, type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't remove the key", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove the {info.name} key?</AlertDialogTitle>
          <AlertDialogDescription>
            Agents using {info.name} models stop working until you add a key again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(event) => {
              event.preventDefault() // close only once it's gone
              remove.mutate({ organisationId: organisation.id, provider: info.provider })
            }}
          >
            {remove.isPending && <Spinner data-icon="inline-start" />}
            Remove key
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/* ---------- Models ---------- */

/**
 * Settings → Models: the default model and each agent's own. The choices
 * are the models of every connected provider, asked live with its key
 * (PATCH /organisations/:id/settings, PATCH …/agents/:agentId).
 */
export function ModelsSection() {
  return (
    <div className="flex flex-col gap-6">
      <DefaultModelCard />
      <AgentModelsCard />
    </div>
  )
}

function DefaultModelCard() {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const { organisation, settings, role } = useWorkspace()
  const canManage = role === "ADMIN"
  const { data: lists, isPending: loadingModels } = useProviderModels()
  const [provider, setProvider] = React.useState<AiProvider | null>(settings.defaultAiProvider)
  const [model, setModel] = React.useState(settings.defaultModel ?? "")

  const save = useMutation(
    trpc.settings.update.mutationOptions({
      onSuccess: async (_saved, input) => {
        await refresh()
        toast.add({ title: `Default model is now ${labelFor(lists, input.defaultAiProvider, input.defaultModel)}`, type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't save the default", description: errorInfo(error).message, type: "error" }),
    }),
  )

  const connected = settings.providers.filter((p) => p.keyConfigured)
  const list = lists?.find((l) => l.provider === provider)
  const providerItems = connected.map((p) => ({ value: p.provider, label: p.name }))
  // Keep showing a saved provider whose key has since been removed.
  if (provider && !providerItems.some((p) => p.value === provider)) {
    providerItems.push({ value: provider, label: settings.providers.find((p) => p.provider === provider)!.name })
  }

  const hasKey = !!provider && connected.some((p) => p.provider === provider)
  const modelError = model && !MODEL_ID.test(model) ? "Use the model id exactly as the provider writes it." : undefined
  const dirty = provider !== settings.defaultAiProvider || (model || null) !== settings.defaultModel
  const valid = !!provider && !!model && !modelError
  // Type the id when the provider couldn't list its models.
  const typeIt = !!provider && !loadingModels && (!list || list.models.length === 0)

  function pickProvider(value: unknown) {
    const next = value as AiProvider
    setProvider(next)
    setModel(lists?.find((l) => l.provider === next)?.models[0]?.id ?? "")
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!dirty || !valid) return
    save.mutate({ organisationId: organisation.id, defaultAiProvider: provider, defaultModel: model })
  }

  return (
    <form onSubmit={submit} noValidate>
      <Card>
        <CardHeader>
          <CardTitle>Default model</CardTitle>
          <CardDescription>Every agent uses this unless it has its own model below.</CardDescription>
        </CardHeader>
        <CardContent>
          {connected.length === 0 && !provider ? (
            <p className="t-side text-g-3">Connect a provider in AI accounts first; its models show up here.</p>
          ) : (
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Provider</FieldLabel>
                <Select items={providerItems} value={provider} onValueChange={pickProvider} disabled={!canManage}>
                  <SelectTrigger className="w-full" aria-label="Provider">
                    <SelectValue placeholder="Choose a provider" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {providerItems.map((p) => (
                        <SelectItem key={p.value} value={p.value}>
                          <span className="flex items-center gap-2">
                            <ProviderIcon provider={p.value} className="size-5 bg-transparent [&_svg]:size-4" />
                            {p.label}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {provider && !hasKey && (
                  <FieldDescription>Add a {shortName(providerItems.find((p) => p.value === provider)!.label)} key in AI accounts, or agents won&apos;t be able to run.</FieldDescription>
                )}
              </Field>
              <Field data-invalid={modelError ? true : undefined}>
                <FieldLabel htmlFor="default-model">Model</FieldLabel>
                {typeIt ? (
                  <Input
                    id="default-model"
                    placeholder="Model id, as the provider writes it"
                    value={model}
                    onChange={(e) => setModel(e.target.value.trim())}
                    disabled={!canManage}
                    aria-invalid={!!modelError}
                  />
                ) : (
                  <ModelPicker
                    id="default-model"
                    value={provider && model ? `${provider}:${model}` : null}
                    onChange={(v) => setModel(splitModelValue(v).model)}
                    lists={list ? [list] : []}
                    loading={loadingModels}
                    current={labelFor(lists, provider, model)}
                    disabled={!canManage || loadingModels || !provider}
                  />
                )}
                {modelError ? (
                  <FieldError>{modelError}</FieldError>
                ) : (
                  list?.error && <FieldDescription className="text-destructive">{list.error}</FieldDescription>
                )}
              </Field>
            </FieldGroup>
          )}
        </CardContent>
        {canManage && (connected.length > 0 || provider) && (
          <CardFooter className="justify-end">
            <Button type="submit" disabled={!dirty || !valid || save.isPending}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Save default
            </Button>
          </CardFooter>
        )}
      </Card>
    </form>
  )
}

function AgentModelsCard() {
  const trpc = useTRPC()
  const refresh = useRefresh()
  const { organisation, settings, role } = useWorkspace()
  const canManage = role === "ADMIN"
  const { data: lists, isPending: loadingModels } = useProviderModels()
  const defaultLabel = labelFor(lists, settings.defaultAiProvider, settings.defaultModel)

  const update = useMutation(
    trpc.agents.update.mutationOptions({
      onSuccess: async (agent) => {
        await refresh()
        toast.add({
          title: agent.model
            ? `${displayName(agent.name)} now uses ${labelFor(lists, agent.aiProvider, agent.model)}`
            : `${displayName(agent.name)} uses the default again`,
          type: "success",
        })
      },
      onError: (error) => toast.add({ title: "Couldn't change the model", description: errorInfo(error).message, type: "error" }),
    }),
  )

  function change(agentId: string, value: string) {
    const { provider, model } = value === USE_DEFAULT ? { provider: null, model: null } : splitModelValue(value)
    update.mutate({ organisationId: organisation.id, agentId, aiProvider: provider, model })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent models</CardTitle>
        <CardDescription>Give an agent its own model, or leave it on the default.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Agent</TableHead>
              <TableHead>Model</TableHead>
              <TableHead className="pr-6 text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {settings.agents.map((agent) => {
              const value = agent.usesDefault ? USE_DEFAULT : `${agent.aiProvider}:${agent.model}`
              const saving = update.isPending && update.variables?.agentId === agent.id
              return (
                <TableRow key={agent.id}>
                  <TableCell className="pl-6">
                    <div className="flex items-center gap-3">
                      <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-8" />
                      <div className="flex min-w-0 flex-col">
                        <span className="t-name text-g-1">{displayName(agent.name)}</span>
                        <span className="truncate t-meta text-g-3">{agent.role}</span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <ModelPicker
                        size="sm"
                        className="w-60"
                        aria-label={`Model for ${agent.name}`}
                        value={value}
                        onChange={(v) => v !== value && change(agent.id, v)}
                        lists={lists}
                        loading={loadingModels}
                        defaultOption={`Default · ${defaultLabel}`}
                        current={labelFor(lists, agent.aiProvider, agent.model)}
                        disabled={!canManage || saving}
                      />
                      {saving && <Spinner />}
                    </div>
                  </TableCell>
                  <TableCell className="pr-6 text-right">
                    {agent.ready ? (
                      <Badge variant="secondary">Ready</Badge>
                    ) : (
                      <span className="status-pill" data-status="needs-you">
                        <span className="status-dot" aria-hidden="true" />
                        {agent.effectiveModel ? "Needs a key" : "Needs a model"}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
