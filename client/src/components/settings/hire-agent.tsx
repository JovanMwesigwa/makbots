"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronLeftIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { ModelSelect } from "@/components/agents/agent-profile"
import { useWorkspace } from "@/components/agents/use-workspace"
import { splitModelValue, USE_DEFAULT } from "@/components/settings/model-picker"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { CHARACTERS, displayName } from "@/lib/agents"
import { errorInfo } from "@/lib/api/errors"
import { backPath, withHired } from "@/lib/hire-return"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

type CharacterKey = (typeof CHARACTERS)[number]["key"]

/** Same limits as the backend's agent DTO. */
const LIMITS = { name: 50, job: 100 }

/** Jobs to start from: the job, what the agent is told, and the apps it's given. */
interface Job {
  label: string
  role: string
  instructions: string
  tools: string[]
}

const JOBS: Job[] = [
  {
    label: "Find new customers",
    role: "Finds new customers",
    instructions:
      "Find companies and people who'd want what we make. Research each one, say why they're a fit, and draft a first message for me to approve. Never contact anyone without my approval.",
    tools: ["web_search", "hubspot"],
  },
  {
    label: "Chase unpaid invoices",
    role: "Chases unpaid invoices",
    instructions:
      "Keep track of invoices that are due or late. Draft polite reminders for me to approve, and tell me who still hasn't paid each week.",
    tools: ["gmail", "google_sheets"],
  },
  {
    label: "Run our X account",
    role: "Runs our X account",
    instructions:
      "Draft posts about what we ship and what's happening in our space, in our voice. Watch mentions and replies, and flag anything that needs me. Nothing is posted without my approval.",
    tools: ["x", "web_search"],
  },
  {
    label: "Write SEO articles",
    role: "Writes SEO articles",
    instructions:
      "Find topics people search for that we can answer well, then research and write clear, accurate articles. Cite your sources and never invent facts.",
    tools: ["web_search", "notion"],
  },
  {
    label: "Watch our competitors",
    role: "Watches our competitors",
    instructions:
      "Follow our competitors' launches, pricing, posts and hires. Send me a short summary of what changed each week, and tell me at once about anything big.",
    tools: ["web_search", "x"],
  },
  {
    label: "Answer customer emails",
    role: "Answers customer emails within the hour",
    instructions:
      "Read new customer emails, answer what you can from our docs, and draft replies for me to approve. Escalate refunds, legal questions and anything angry to me.",
    tools: ["gmail", "intercom"],
  },
]

const MORE_JOBS: Job[] = [
  {
    label: "Track our treasury",
    role: "Tracks our treasury",
    instructions:
      "Keep an eye on our multisig balances and token prices. Send a weekly treasury summary and flag large moves or anything unusual at once.",
    tools: ["safe", "etherscan", "google_sheets"],
  },
  {
    label: "Run our community",
    role: "Runs our community",
    instructions:
      "Welcome new members, answer common questions from our docs, and flag scams, bugs and anything that needs the team.",
    tools: ["discord", "telegram"],
  },
  {
    label: "Follow governance",
    role: "Follows governance",
    instructions:
      "Track proposals and votes in the DAOs we're part of. Summarise each proposal, what it means for us, and when voting closes.",
    tools: ["snapshot", "tally", "discourse"],
  },
  {
    label: "Triage bug reports",
    role: "Triages bug reports",
    instructions:
      "Read new issues, reproduce what you can, label and prioritise them, and tell me about anything critical straight away.",
    tools: ["github", "linear"],
  },
  {
    label: "Write the weekly report",
    role: "Writes the weekly report",
    instructions:
      "Every week, gather what the team shipped, the numbers that moved and what's blocked, and write a short report for everyone.",
    tools: ["notion", "google_sheets", "slack"],
  },
]

/** A name for the character that no agent here has yet: "Nori", else "Nori 2"… */
function freeName(key: string, taken: Set<string>): string {
  const base = displayName(key)
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

/**
 * Hiring a new agent: pick a character (it comes with a name, which you can
 * change), where it works, the model it runs on and its job. A job picked
 * from the suggestions also gives the agent instructions and apps to start
 * with. Hiring opens a chat with it.
 */
export function HireAgent() {
  const trpc = useTRPC()
  const router = useRouter()
  const queryClient = useQueryClient()
  const workspace = useWorkspace()
  const rise = useAnimation("rise")
  // Hired from somewhere else (a group's members): back there afterwards, with them.
  const params = useSearchParams()
  const back = backPath(params.get("back"))
  // Hired to crew a group's session: they join that group too.
  const group = params.get("group")

  const taken = React.useMemo(() => new Set(workspace.agents.map((a) => a.name.toLowerCase())), [workspace.agents])
  // Start with a character nobody here looks like yet, if there is one.
  const [character, setCharacter] = React.useState<CharacterKey>(
    () => CHARACTERS.find((c) => !workspace.agents.some((a) => a.avatar === c.key))?.key ?? CHARACTERS[0].key,
  )
  const [name, setName] = React.useState(() => freeName(character, taken))
  const [nameEdited, setNameEdited] = React.useState(false)
  const [organisationId, setOrganisationId] = React.useState(workspace.organisation.id)
  const [model, setModel] = React.useState(USE_DEFAULT)
  const [job, setJob] = React.useState("")
  const [moreJobs, setMoreJobs] = React.useState(false)
  const [touched, setTouched] = React.useState(false)

  const organisations = useQuery(trpc.organisations.list.queryOptions())
  // Where they can hire: organisations they're an admin of.
  const places = (organisations.data ?? [{ ...workspace.organisation, role: workspace.role }]).filter((o) => o.role === "ADMIN")
  const here = organisationId === workspace.organisation.id

  const hire = useMutation(trpc.agents.create.mutationOptions())
  const switchTo = useMutation(trpc.organisations.switch.mutationOptions())
  const join = useMutation(trpc.teamChat.update.mutationOptions())
  const server = hire.error ? errorInfo(hire.error) : null

  const chosen = CHARACTERS.find((c) => c.key === character)!
  const template = [...JOBS, ...MORE_JOBS].find((j) => j.role === job.trim())
  const errors = {
    name:
      (!name.trim() ? "Give them a name." : name.trim().length > LIMITS.name ? `Keep it under ${LIMITS.name} characters.` : undefined) ??
      server?.fieldErrors.name?.[0] ??
      (server?.code === "CONFLICT" ? "Another agent already has this name." : undefined),
    job:
      (!job.trim()
        ? touched
          ? "Say what their job is."
          : undefined
        : job.trim().length > LIMITS.job
          ? `Keep it under ${LIMITS.job} characters: you can add details to their instructions later.`
          : undefined) ?? server?.fieldErrors.role?.[0],
  }

  function pick(key: CharacterKey) {
    hire.reset()
    setCharacter(key)
    // The character's name, unless they've typed their own.
    if (!nameEdited) setName(freeName(key, taken))
  }

  function pickJob(next: Job) {
    hire.reset()
    setJob(next.role)
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (!name.trim() || !job.trim() || errors.name || errors.job) return
    const own = here && model !== USE_DEFAULT ? splitModelValue(model) : null
    try {
      const agent = await hire.mutateAsync({
        organisationId,
        name: name.trim(),
        role: job.trim(),
        avatar: character,
        instructions: template?.instructions ?? job.trim(),
        tools: template?.tools ?? [],
        ...(own && { aiProvider: own.provider, model: own.model }),
      })
      if (!here) await switchTo.mutateAsync({ organisationId })
      if (here && group) {
        const chats = await queryClient.fetchQuery(trpc.teamChat.list.queryOptions({ organisationId }))
        const chat = chats.find((c) => c.id === group)
        if (chat) {
          await join
            .mutateAsync({ organisationId, teamChatId: chat.id, agentIds: [...chat.agentIds, agent.id] })
            .catch(() =>
              toast.add({ title: `Couldn't add ${displayName(agent.name)} to ${chat.name}`, description: "Add them from the group's members.", type: "error" }),
            )
        }
      }
      await queryClient.invalidateQueries()
      toast.add({ title: `${displayName(agent.name)} is on the team`, type: "success" })
      router.push(back && here ? withHired(back, agent.id) : `/agents/${agent.id}`)
    } catch {
      // Shown by the fields (hire.error), or below the button.
    }
  }

  const pending = hire.isPending || switchTo.isPending
  const allowed = places.length > 0
  const failed = server && !errors.name && !errors.job ? server.message : switchTo.error ? errorInfo(switchTo.error).message : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center border-b border-border px-3 md:hidden">
        <SidebarTrigger />
        <span className="ml-2 t-label text-g-1">Hire an agent</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <form
          onSubmit={submit}
          noValidate
          className="mx-auto flex w-full max-w-[640px] flex-col gap-7 px-4 py-8 md:px-6 md:py-10"
          {...rise}
        >
          <div className="flex flex-col gap-4">
            <Button variant="ghost" size="sm" className="-ml-2 w-fit" nativeButton={false} render={<Link href={back ?? "/settings/agents"} />}>
              <ChevronLeftIcon data-icon="inline-start" />
              Back
            </Button>
            <h1 className="t-title text-g-1">Hire an agent for a job</h1>
            {!allowed && (
              <p className="t-side text-g-3">Only admins can hire agents. Ask an admin of {workspace.organisation.name}.</p>
            )}
          </div>

          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Character</legend>
            <div role="radiogroup" aria-label="Character" className="grid grid-cols-4 gap-1 sm:grid-cols-6">
              {CHARACTERS.map((c, index) => (
                <CharacterTile key={c.key} index={index} characterKey={c.key} selected={c.key === character} onSelect={() => pick(c.key)} />
              ))}
            </div>
            <p className="t-side text-g-2" aria-live="polite">
              {chosen.tagline}
            </p>
          </fieldset>

          <Field data-invalid={errors.name ? true : undefined}>
            <FieldLabel htmlFor="hire-name">Name</FieldLabel>
            <Input
              id="hire-name"
              value={name}
              maxLength={LIMITS.name + 10}
              onChange={(e) => {
                hire.reset()
                setName(e.target.value)
                setNameEdited(true)
              }}
              aria-invalid={!!errors.name}
              className="h-10"
            />
            <FieldError>{errors.name}</FieldError>
          </Field>

          <Field>
            <FieldLabel htmlFor="hire-workspace">Workspace</FieldLabel>
            <NativeSelect
              id="hire-workspace"
              className="w-full"
              value={organisationId}
              onChange={(e) => {
                hire.reset()
                setOrganisationId(e.target.value)
              }}
              disabled={places.length < 2}
            >
              {places.map((o) => (
                <NativeSelectOption key={o.id} value={o.id}>
                  {o.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>

          <Field>
            <FieldLabel>Model</FieldLabel>
            <ModelSelect
              value={here ? model : USE_DEFAULT}
              defaultProvider={workspace.settings.defaultAiProvider}
              defaultModel={workspace.settings.defaultModel}
              disabled={!here}
              onChange={setModel}
            />
            <FieldDescription>
              {here
                ? "Follow the organisation's default, or pick one for this agent."
                : "They'll run on that organisation's default model. You can change it once they're hired."}
            </FieldDescription>
          </Field>

          <Field data-invalid={errors.job ? true : undefined}>
            <FieldLabel htmlFor="hire-job">What&apos;s their job?</FieldLabel>
            <Textarea
              id="hire-job"
              rows={3}
              value={job}
              placeholder="Answer customer emails within the hour"
              onChange={(e) => {
                hire.reset()
                setJob(e.target.value)
              }}
              aria-invalid={!!errors.job}
              className="t-read"
            />
            <FieldError>{errors.job}</FieldError>
            <div role="group" aria-label="Suggested jobs" className="flex flex-wrap gap-2 pt-1">
              {(moreJobs ? [...JOBS, ...MORE_JOBS] : JOBS).map((j) => (
                <button
                  key={j.label}
                  type="button"
                  aria-pressed={template === j}
                  onClick={() => pickJob(j)}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 t-label transition-colors",
                    template === j
                      ? "bg-primary/10 text-primary"
                      : "bg-(--g-well) text-g-2 hover:bg-(--g-well-hover) hover:text-g-1",
                  )}
                >
                  {j.label}
                </button>
              ))}
              {!moreJobs && (
                <Button type="button" variant="secondary" className="rounded-full" onClick={() => setMoreJobs(true)}>
                  More jobs
                </Button>
              )}
            </div>
            {template && (
              <FieldDescription>
                They&apos;ll start with instructions for this job and these apps: {template.tools.map((t) => t.replaceAll("_", " ")).join(", ")}.
              </FieldDescription>
            )}
          </Field>

          <div className="flex flex-col gap-2">
            <Button type="submit" size="lg" className="h-10 w-fit px-6" disabled={pending || !allowed}>
              {pending && <Spinner data-icon="inline-start" />}
              {pending ? "Hiring…" : `Hire ${name.trim() ? displayName(name.trim()) : "them"}`}
            </Button>
            {failed && (
              <p role="alert" className="t-meta text-destructive">
                {failed}
              </p>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}

function CharacterTile({
  characterKey,
  index,
  selected,
  onSelect,
}: {
  characterKey: CharacterKey
  index: number
  selected: boolean
  onSelect: () => void
}) {
  const pop = useAnimation(["pop", "press"], { index })
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex flex-col items-center gap-1.5 rounded-(--g-r-xl) px-1 pt-3 pb-2 transition-colors",
        selected ? "bg-primary/10 text-primary" : "text-g-2 hover:bg-(--g-well) hover:text-g-1",
      )}
      {...pop}
    >
      <AgentAvatar name={characterKey} avatar={characterKey} className="size-14 sm:size-16" />
      <span className="t-label">{displayName(characterKey)}</span>
    </button>
  )
}
