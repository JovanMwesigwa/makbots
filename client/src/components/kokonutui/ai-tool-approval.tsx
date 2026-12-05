"use client"

/**
 * Ported from Kokonut UI's AI Tool Approval (MIT, https://kokonutui.com):
 * no motion, the app's tokens, buttons and motion presets, and "Always
 * allow" (the agent's own setting) instead of "don't ask again", only for
 * what it may do without asking.
 *
 * The actions an agent asked to take, waiting for you: the first one waiting
 * as a card (Allow / Deny, or hold to allow when it can't be undone), the
 * ones decided folded to a line each above it.
 *
 *   <AIToolApproval
 *     calls={[{ id, tool: "calendar_create_event", title: "Add to your calendar",
 *               input: "Call with Ana · Fri 4 Dec, 15:00–15:30", state: "approval-requested" }]}
 *     onRespond={(id, approved) => decide(id, approved)}
 *   />
 */

import * as React from "react"
import { ChevronRightIcon, KeyRoundIcon, UsersIcon, WrenchIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export type ToolApprovalState =
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-denied"
  | "output-error"

export interface ToolApprovalCall {
  /** Stable across renders, e.g. the approval's id. */
  id: string
  /** The tool's name, shown small beside the title. */
  tool: string
  /** What it asks, e.g. "Add to your calendar". */
  title: string
  /** What exactly: lines of text, or fields as a table. */
  input: string | Record<string, string>
  /** Why the agent asks, under the input. */
  reason?: string
  /** Can't be undone (deleting): allowed by holding the button. */
  destructive?: boolean
  state: ToolApprovalState
  /** What became of it, for its folded line: "Added", "Turned down"… */
  outcome?: string
  /** More about the outcome (the error, the reason it was turned down), opened from its line. */
  output?: string
  icon?: React.ReactNode
  /**
   * Others who could do it instead (teammates who have the access): each a
   * button beside Allow, answering with its `id` as the choice.
   */
  alternatives?: { id: string; name: string; avatar?: React.ReactNode }[]
  /** Who's asking (the agent), for "Koko can do this for Nori". */
  requester?: string
  /** It can be allowed and the agent left to do things like it without asking ("Always allow"). */
  canAlwaysAllow?: boolean
}

export interface AIToolApprovalProps {
  calls: ToolApprovalCall[]
  /**
   * Allow or deny (or one of the alternatives, as `choice`; or allow and
   * `alwaysAllow`); while the promise runs the card's buttons wait.
   */
  onRespond: (id: string, approved: boolean, choice?: string, alwaysAllow?: boolean) => unknown
  className?: string
}

const HOLD_MS = 1200

function ToolInput({ input }: { input: ToolApprovalCall["input"] }) {
  if (typeof input === "string") {
    return (
      <p className="rounded-lg bg-foreground/[0.04] px-3 py-2.5 t-body whitespace-pre-line text-g-1 ring-1 ring-border/70">{input}</p>
    )
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-foreground/[0.04] px-3 py-2.5 text-[13px] ring-1 ring-border/70">
      {Object.entries(input).map(([key, value]) => (
        <div className="contents" key={key}>
          <dt className="text-g-3">{key}</dt>
          <dd className="min-w-0 truncate font-mono text-g-1">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * Allow, for what can't be undone. The fill wipes across while held and
 * runs back quickly when let go early, so a slip never confirms.
 */
function HoldToAllow({ onConfirm, disabled }: { onConfirm: () => void; disabled?: boolean }) {
  const [holding, setHolding] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = () => {
    if (disabled) return
    // A key and a pointer can both start a hold; keep only one timer.
    if (timer.current) clearTimeout(timer.current)
    setHolding(true)
    timer.current = setTimeout(() => {
      setHolding(false)
      onConfirm()
    }, HOLD_MS)
  }
  const stop = () => {
    setHolding(false)
    if (timer.current) clearTimeout(timer.current)
  }
  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const label = "Hold to allow"
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label="Allow. Press and hold to confirm"
      className="relative h-8 overflow-hidden rounded-full bg-destructive/10 px-3.5 t-label text-destructive ring-1 ring-destructive/20 outline-none select-none focus-visible:ring-2 focus-visible:ring-destructive disabled:opacity-60"
      onBlur={stop}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault()
          start()
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") stop()
      }}
      onPointerCancel={stop}
      onPointerDown={(event) => {
        // A right click or a pen's barrel button is not a hold.
        if (event.button === 0) start()
      }}
      onPointerLeave={stop}
      onPointerUp={stop}
    >
      {label}
      <span
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center bg-destructive text-white"
        style={{
          clipPath: holding ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
          transition: holding ? `clip-path ${HOLD_MS}ms linear` : "clip-path 200ms var(--g-spring)",
        }}
      >
        {label}
      </span>
    </button>
  )
}

function ApprovalCard({
  call,
  busy,
  onRespond,
}: {
  call: ToolApprovalCall
  busy: "allow" | "deny" | null
  onRespond: (approved: boolean, choice?: string, alwaysAllow?: boolean) => void
}) {
  const titleId = React.useId()
  const press = useAnimation("press")
  if (call.alternatives?.length) return <HandoffChoice call={call} busy={busy} onRespond={onRespond} />
  return (
    <section
      aria-labelledby={titleId}
      data-call-id={call.id}
      // Focus target when the card before it is decided from the keyboard.
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) onRespond(false)
      }}
      className="rounded-(--g-r-xl) bg-card p-3 shadow-xs ring-1 ring-border outline-none"
    >
      <header className="mb-2.5 flex items-center gap-2">
        <span className={cn("flex size-4 shrink-0 items-center justify-center [&_svg]:size-4", call.destructive ? "text-destructive" : "text-primary")}>
          {call.icon ?? <WrenchIcon />}
        </span>
        <h2 id={titleId} className="min-w-0 truncate t-label text-g-1">
          {call.title}
        </h2>
        <span className="hidden shrink-0 font-mono text-xs text-g-4 sm:inline">{call.tool}</span>
        {call.destructive && (
          <span className="ml-auto shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">Can&apos;t be undone</span>
        )}
      </header>
      <ToolInput input={call.input} />
      {call.reason && <p className="mt-2 t-meta leading-relaxed text-g-3">{call.reason}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="t-meta text-g-4">{busy ? (busy === "allow" ? "Allowing…" : "Turning it down…") : "Waiting for you"}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button {...press} variant="ghost" size="sm" className="rounded-full" disabled={!!busy} onClick={() => onRespond(false)}>
            Deny
          </Button>
          {call.canAlwaysAllow && (
            <Button
              {...press}
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={!!busy}
              title={`Allow this, and let ${call.requester ?? "the agent"} do things like it without asking. Sensitive requests still ask.`}
              onClick={() => onRespond(true, undefined, true)}
            >
              Always allow
            </Button>
          )}
          {call.destructive ? (
            <HoldToAllow disabled={!!busy} onConfirm={() => onRespond(true)} />
          ) : (
            <Button {...press} size="sm" className="rounded-full px-4" disabled={!!busy} onClick={() => onRespond(true)}>
              Allow
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * An access request a teammate could take instead: handing it to them is
 * the main way (pick one, "Ask Koko"); giving the agent the access itself
 * sits folded underneath, so access isn't handed out by habit.
 */
function HandoffChoice({
  call,
  busy,
  onRespond,
}: {
  call: ToolApprovalCall
  busy: "allow" | "deny" | null
  onRespond: (approved: boolean, choice?: string) => void
}) {
  const titleId = React.useId()
  const press = useAnimation("press")
  const alternatives = call.alternatives ?? []
  const [picked, setPicked] = React.useState(alternatives[0]?.id)
  const chosen = alternatives.find((a) => a.id === picked) ?? alternatives[0]
  const who = call.requester ?? "This agent"
  const name = (n: string) => <span className="capitalize">{n}</span>
  return (
    <section
      aria-labelledby={titleId}
      data-call-id={call.id}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) onRespond(false)
      }}
      className="rounded-(--g-r-xl) bg-card p-3 shadow-xs ring-1 ring-border outline-none"
    >
      <header className="flex items-center gap-2">
        <span className="flex size-4 shrink-0 items-center justify-center text-primary [&_svg]:size-4">
          <UsersIcon />
        </span>
        <h2 id={titleId} className="min-w-0 truncate t-label text-g-1">
          {alternatives.length === 1 ? <>{name(chosen.name)} can do this</> : "A teammate can do this"}
        </h2>
      </header>
      <p className="mt-1 ml-6 t-meta leading-relaxed text-g-3">
        {name(who)} doesn&apos;t have access for this.{" "}
        {alternatives.length === 1 ? <>{name(chosen.name)} already does, and can take it from here.</> : "These teammates already do:"}
      </p>

      <div role="radiogroup" aria-label="Who takes it over" className="mt-3 flex flex-col gap-1.5">
        {alternatives.map((alt) => {
          const on = alt.id === chosen.id
          return (
            <button
              key={alt.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!!busy}
              onClick={() => setPicked(alt.id)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-left ring-1 transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                on ? "bg-primary/[0.06] ring-primary/40" : "ring-border/70 hover:bg-foreground/[0.03]",
              )}
            >
              <span className="flex size-8 shrink-0 overflow-hidden rounded-full bg-secondary [&>*]:size-full">{alt.avatar}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate t-label text-g-1 capitalize">{alt.name}</span>
                <span className="truncate t-meta text-g-3">Has access · {typeof call.input === "string" ? call.input.split("\n")[0] : call.title}</span>
              </span>
              {alternatives.length > 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-full ring-1 transition-colors duration-150",
                    on ? "bg-primary ring-primary" : "ring-g-4/60",
                  )}
                >
                  <span className={cn("size-1.5 rounded-full bg-primary-foreground transition-opacity", on ? "opacity-100" : "opacity-0")} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className="mt-3 flex items-center gap-2">
        <span className="t-meta text-g-4">{busy ? (busy === "allow" ? "Handing over…" : "Turning it down…") : "Waiting for you"}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button {...press} variant="ghost" size="sm" className="rounded-full" disabled={!!busy} onClick={() => onRespond(false)}>
            Not now
          </Button>
          <Button {...press} size="sm" className="rounded-full px-4" disabled={!!busy} onClick={() => onRespond(true, chosen.id)}>
            Ask {name(chosen.name)}
          </Button>
        </div>
      </div>

      {/* Giving the agent the access itself: there, but not the way in. */}
      <Collapsible className="mt-2 border-t border-border/60 pt-1">
        <CollapsibleTrigger
          disabled={!!busy}
          className="group flex w-full items-center gap-1.5 rounded-md py-1.5 text-left t-meta text-g-3 outline-none transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-200 group-data-panel-open:rotate-90" />
          Or give {name(who)} access instead
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
          <div className="flex flex-wrap items-center gap-2 pt-1 pb-1 pl-5">
            <span className="flex min-w-0 flex-1 items-center gap-2 t-meta text-g-2">
              <KeyRoundIcon aria-hidden="true" className="size-3.5 shrink-0 text-g-4" />
              <span className="min-w-0 truncate">{call.title}{typeof call.input === "string" && call.input ? ` · ${call.input.split("\n")[0]}` : ""}</span>
            </span>
            <Button {...press} variant="secondary" size="xs" className="rounded-full" disabled={!!busy} onClick={() => onRespond(true)}>
              Give access
            </Button>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}

function StatusIcon({ state }: { state: ToolApprovalState }) {
  if (state === "approval-responded") return <RingSpinner className="text-g-3" />
  if (state === "output-available")
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-3.5 text-primary">
        <path className="ai-draw" pathLength={1} d="M3.5 8.5 6.5 11.5 12.5 4.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" />
      </svg>
    )
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={cn("size-3.5", state === "output-error" ? "text-destructive" : "text-g-4")}>
      <path d="M4.5 4.5l7 7m0-7-7 7" stroke="currentColor" strokeLinecap="round" strokeWidth="1.75" />
    </svg>
  )
}

const VERBS: Record<Exclude<ToolApprovalState, "approval-requested">, string> = {
  "approval-responded": "Doing",
  "output-available": "Done",
  "output-denied": "Denied",
  "output-error": "Failed",
}

/** A decided call, folded to one line; what became of it opens on click. */
function DecidedLine({ call, still }: { call: ToolApprovalCall; still: boolean }) {
  const state = call.state as Exclude<ToolApprovalState, "approval-requested">
  const rise = useAnimation("rise", { disabled: still })
  const denied = state === "output-denied"
  const line = (
    <>
      <span className="flex size-4 shrink-0 items-center justify-center">
        <StatusIcon state={state} />
      </span>
      <span className={cn("shrink-0", denied ? "text-g-4" : "text-g-2")}>{call.outcome ?? VERBS[state]}</span>
      <span className={cn("min-w-0 truncate", denied ? "text-g-4 line-through decoration-g-4/50" : "text-g-1")}>{call.title}</span>
    </>
  )
  const lineClass = "flex w-full items-center gap-2.5 rounded-md py-1.5 text-left text-[13px] leading-5"
  if (!call.output || state === "approval-responded") {
    return (
      <div {...rise} className={lineClass}>
        {line}
      </div>
    )
  }
  return (
    <Collapsible {...rise}>
      <CollapsibleTrigger className={cn(lineClass, "group outline-none focus-visible:ring-2 focus-visible:ring-ring/40")}>
        {line}
        <ChevronRightIcon aria-hidden="true" className="ml-auto size-3.5 shrink-0 text-g-4 transition-transform duration-200 group-hover:text-g-2 group-data-panel-open:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
        <p className="pb-1.5 pl-6.5 t-meta whitespace-pre-line text-g-3">{call.output}</p>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function AIToolApproval({ calls, onRespond, className }: AIToolApprovalProps) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [busy, setBusy] = React.useState<{ id: string; allow: boolean } | null>(null)
  // Set when the user decides with focus inside, so the next card takes
  // focus instead of it falling back to the page.
  const refocusRef = React.useRef(false)
  // Calls already decided when the list mounts (an older turn) sit still.
  const [mountedIds] = React.useState(() => new Set(calls.filter((c) => c.state !== "approval-requested").map((c) => c.id)))
  const cardMotion = useAnimation("rise")

  const pending = calls.filter((call) => call.state === "approval-requested")
  const decided = calls.filter((call) => call.state !== "approval-requested")
  const current = pending[0]

  const respond = async (id: string, approved: boolean, choice?: string, alwaysAllow?: boolean) => {
    refocusRef.current = Boolean(rootRef.current?.contains(document.activeElement))
    setBusy({ id, allow: approved })
    try {
      await onRespond(id, approved, choice, alwaysAllow)
    } finally {
      setBusy(null)
    }
  }

  const currentId = current?.id
  React.useEffect(() => {
    if (!(currentId && refocusRef.current)) return
    refocusRef.current = false
    const root = rootRef.current
    const focused = document.activeElement
    // Leave focus alone if the user has moved on elsewhere meanwhile.
    if (focused && focused !== document.body && !root?.contains(focused)) return
    root?.querySelector<HTMLElement>(`[data-call-id="${CSS.escape(currentId)}"]`)?.focus()
  }, [currentId])

  return (
    <div ref={rootRef} className={cn("w-full max-w-md", className)}>
      {/* A tray only while something waits for the user; done ones are plain lines, like tool calls. */}
      <div
        className={cn(
          current && "rounded-[calc(var(--g-r-xl)+6px)] bg-foreground/[0.04] p-1.5 ring-1 ring-border/50 backdrop-blur-sm",
        )}
      >
        {decided.length > 0 && (
          <div className={cn(current && "px-2.5 pt-1 pb-1.5")}>
            {decided.map((call) => (
              <DecidedLine key={call.id} call={call} still={mountedIds.has(call.id)} />
            ))}
          </div>
        )}
        {current && (
          <div key={current.id} {...cardMotion}>
            {pending.length > 1 && <p className="px-2.5 pb-1.5 t-meta text-g-3 tabular-nums">1 of {pending.length} waiting</p>}
            <ApprovalCard
              call={current}
              busy={busy?.id === current.id ? (busy.allow ? "allow" : "deny") : null}
              onRespond={(approved, choice, alwaysAllow) => void respond(current.id, approved, choice, alwaysAllow)}
            />
          </div>
        )}
      </div>
    </div>
  )
}

export default AIToolApproval
