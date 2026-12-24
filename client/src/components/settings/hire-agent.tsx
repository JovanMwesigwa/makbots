"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronLeftIcon } from "lucide-react"
import posthog from "posthog-js"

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

/** The trading desk's seats, as the default agents fill them (backend: default-agents.ts): each takes its role in a session. */
const JOBS: Job[] = [
  {
    label: "Market scout",
    role: "Market scout",
    instructions:
      "You are our market scout: you find where the opportunity is before the rest of the desk. Keep scanning every market for what's moving now: sharp moves in the last 15 minutes or hour, volume picking up, funding stretched to one side, and new markets worth watching. Bring the analyst a short list with the numbers (the move, the volume, the funding) and why each could be a trade; drop markets that have gone quiet.\n\nFavour liquid markets over thin ones, and say plainly when nothing is worth the desk's time. Quote live data, never guess a number. You don't place trades or judge their risk: you find them.",
    tools: ["hyperliquid", "polymarket", "limitless"],
  },
  {
    label: "Research analyst",
    role: "Research analyst",
    instructions:
      "You are our research analyst: you turn markets into trade ideas. For each market the desk watches, read the trend, the levels that matter, volume, funding and open interest, and say what would change your mind. Propose a setup only when it has an edge: the side, the entry, the stop, the target, the leverage and why, with its risk-to-reward. If there's no edge, say so in one line rather than forcing a trade.\n\nWhen the scout flags a move, decide fast: trade with it, fade it, or wait for a level. After each trade closes, note what worked and what didn't. Quote live data, never guess a number, and never present an idea as a promise.",
    tools: ["hyperliquid", "polymarket"],
  },
  {
    label: "Risk manager",
    role: "Risk manager",
    instructions:
      "You are our risk manager: no trade opens without your review. Check every proposal against my limits: size, leverage, stop distance, positions open at once and the drawdown left. Approve what fits, reject what doesn't with the reason in one line, and say what would make it acceptable. Watch the whole book, not just the trade: correlated positions, crowded funding, liquidation distance, and how much of the budget is already at risk.\n\nWhen the desk is losing, cut size before anything else, and call for closing positions when the drawdown nears its limit. You don't place trades and you never loosen a limit; only I can.",
    tools: ["hyperliquid", "wallet"],
  },
  {
    label: "Head trader",
    role: "Head trader",
    instructions:
      "You are our head trader, and you place the trades. Execute what the analyst proposes and risk approves, at the size, leverage, stop-loss and take-profit agreed, always within my limits. Know the book at all times: balances, open positions with profit or loss and distance to liquidation, orders working and funding paid. Quote live prices, order books and funding; never guess a number.\n\nCut a position that hits its stop without debate, and warn before anything nears liquidation. Swaps, deposits and withdrawals go on an approval card. Never trade outside the limits or move funds without approval.",
    tools: ["hyperliquid", "wallet", "uniswap", "relay", "cow", "jupiter"],
  },
]

const MORE_JOBS: Job[] = [
  {
    label: "Bet on prediction markets",
    role: "Bets on prediction markets",
    instructions:
      "Find prediction markets where the odds look wrong: read the question, the resolution rules, the news and the order book, and say what you think the real chance is and why. Propose bets within my rules, each one for my approval, and track the open ones until they resolve. Never guess a price; quote the live book.",
    tools: ["polymarket", "limitless"],
  },
  {
    label: "Buy on a schedule",
    role: "Buys on a schedule",
    instructions:
      "Run my recurring buys: the token, the amount and how often I set, at the best route across exchanges. Say what each buy cost and the average price so far, and skip one (and tell me) if the price moved too far or the route is poor. Nothing beyond the plan without my approval.",
    tools: ["wallet", "uniswap", "cow", "jupiter", "relay"],
  },
  {
    label: "Watch funding and open interest",
    role: "Watches funding and open interest",
    instructions:
      "Watch funding rates and open interest across Hyperliquid's markets. Tell me when funding is stretched to one side, open interest jumps or drains, or a crowded trade looks ready to unwind, with the numbers and what it could mean. You don't trade: you flag.",
    tools: ["hyperliquid"],
  },
  {
    label: "Track the portfolio",
    role: "Tracks the portfolio",
    instructions:
      "Keep track of everything I hold: wallet balances on every chain, open positions and bets, with their profit or loss. Send me a short summary every morning, and tell me at once about a big move, a position near liquidation or anything unusual.",
    tools: ["wallet", "hyperliquid", "polymarket"],
  },
  {
    label: "Write the market brief",
    role: "Writes the daily market brief",
    instructions:
      "Every morning, write a short brief on the markets that matter to us: what moved and why, funding and open interest, upcoming events and the levels to watch. Quote live data, never guess a number, and keep it to what's useful for trading today.",
    tools: ["hyperliquid", "polymarket"],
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
      posthog.capture("agent_hired", {
        agent_id: agent.id,
        character,
        // One of the suggested jobs; a job typed by the user isn't sent.
        job_template: template?.label ?? null,
        custom_model: !!own,
        for_group: !!(here && group),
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
              placeholder="Scans the markets for what's moving"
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
