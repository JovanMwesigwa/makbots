"use client"

/**
 * Ported from Kokonut UI's AI Connect (MIT, https://kokonutui.com): no
 * motion (the app's presets and CSS), the app's tokens and buttons, and no
 * demo that plays itself: it's always driven by a real request.
 *
 * An agent's call that needs an app the user hasn't connected: the call,
 * paused, over a card to connect the app right there ("Continue with
 * Gmail"), then the call carrying on once it's connected.
 *
 *   <AIConnect
 *     agent="Nori" app="Gmail" appLogo={<SiGmail />} appColor="#EA4335"
 *     reason="to send the recap to Ana"
 *     scopes={[{ label: "Send email" }, { label: "Read your inbox", denied: true }]}
 *     running="Connecting Gmail" done="Connected Gmail"
 *     status="needs-access"
 *     onConnect={async () => startOAuth()}
 *     onSkip={() => deny()}
 *   />
 */

import * as React from "react"
import { CheckIcon, LockIcon, PauseIcon, XIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export interface ConnectScope {
  label: string
  /** A limit rather than a permission, shown struck through. */
  denied?: boolean
  icon?: React.ReactNode
}

/**
 * Where the request is, from your app: `needs-access` shows the card;
 * `running` is the call carrying on once connected; `skipped` is "Not now".
 */
export type ConnectStatus = "needs-access" | "running" | "done" | "error" | "skipped"

export interface AIConnectProps {
  /** The agent asking, as the person knows it. */
  agent: string
  /** Its mark, about 18px (its initial when left out). */
  agentLogo?: React.ReactNode
  /** The app it needs, e.g. "Gmail". */
  app: string
  /** Its mark, about 18px. */
  appLogo: React.ReactNode
  /** The app's tile and button colour (its brand colour); the primary when left out. */
  appColor?: string
  /** Why, finishing "<agent> needs access…", e.g. "to send the recap to Ana". */
  reason: string
  scopes: ConnectScope[]
  /** The call, while it waits or runs, and once done. */
  running: string
  done: string
  /** What the call works on, e.g. an address. */
  target?: string
  /** Shown on the right of the call once done. */
  result?: string
  status: ConnectStatus
  /** Why the call failed, when `status` is `error`. */
  error?: string
  /**
   * Runs your connect flow. Resolve once connected (or leave the page, for
   * an OAuth redirect); throw and the card stays, with the error's message.
   */
  onConnect: () => Promise<void>
  /** "Not now": shown only when you pass it. */
  onSkip?: () => void
  /** The card's title; "Connect <app> to continue" by default. */
  heading?: string
  /** Under it; "<agent> needs access <reason>." by default. */
  message?: string
  /** The button; "Continue with <app>" by default. */
  action?: string
  /** A connect that failed before (e.g. back from the OAuth screen with an error). */
  connectError?: string
  /** Choices made before connecting, under what's asked (e.g. a wallet's chains). */
  settings?: React.ReactNode
  className?: string
}

type Step = "running" | "blocked" | "authorizing" | "done" | "failed" | "skipped"
type Link = "idle" | "waiting"

function stepOf(status: ConnectStatus, authorizing: boolean): Step {
  switch (status) {
    case "needs-access":
      return authorizing ? "authorizing" : "blocked"
    case "done":
      return "done"
    case "error":
      return "failed"
    case "skipped":
      return "skipped"
    default:
      return "running"
  }
}

const reasonOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "Couldn't connect. Try again."

export function AIConnect({
  agent,
  agentLogo,
  app,
  appLogo,
  appColor,
  reason,
  scopes,
  running,
  done,
  target,
  result,
  status,
  error,
  onConnect,
  onSkip,
  connectError,
  heading,
  message,
  action,
  settings,
  className,
}: AIConnectProps) {
  const [authorizing, setAuthorizing] = React.useState(false)
  const [failure, setFailure] = React.useState<string>()
  // An error from before shows until the next try.
  const [tried, setTried] = React.useState(false)
  const step = stepOf(status, authorizing)
  const asking = step === "blocked" || step === "authorizing"
  const fade = useAnimation("fade")

  const connect = async () => {
    setAuthorizing(true)
    setTried(true)
    setFailure(undefined)
    try {
      await onConnect()
    } catch (e) {
      setFailure(reasonOf(e))
    } finally {
      setAuthorizing(false)
    }
  }

  return (
    <div data-state={step} className={cn("flex w-full max-w-md flex-col", className)}>
      <div className="overflow-hidden rounded-(--g-r-xl) bg-foreground/[0.04] ring-1 ring-border/50">
        <CallBand step={step} app={app} logo={appLogo} running={running} done={done} target={target} result={result} error={error} />
        {asking && (
          <div {...fade}>
            <AccessCard
              agent={agent}
              agentLogo={agentLogo}
              app={app}
              appColor={appColor}
              logo={appLogo}
              scopes={scopes}
              waiting={step === "authorizing"}
              error={failure ?? (tried ? undefined : connectError)}
              onConnect={connect}
              onSkip={onSkip}
              heading={heading ?? `Connect ${app} to continue`}
              message={message ?? `${agent} needs access ${reason}.`}
              action={action ?? `Continue with ${app}`}
              settings={settings}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/** The call itself, in the frame above the card. */
function CallBand({
  step,
  app,
  logo,
  running,
  done,
  target,
  result,
  error,
}: {
  step: Step
  app: string
  logo: React.ReactNode
  running: string
  done: string
  target?: string
  result?: string
  error?: string
}) {
  const fade = useAnimation("fade")
  const paused = step === "blocked" || step === "authorizing"
  let label = running
  if (step === "done") label = done
  else if (step === "skipped") label = "Stopped before it ran"
  else if (step === "failed") label = error ?? "Didn't finish"

  return (
    <div className="flex h-10 items-center gap-2 px-4 text-[13px]">
      <span className="flex size-4 items-center justify-center text-g-1">
        <StateIcon step={step} />
      </span>
      <span
        key={label}
        {...fade}
        className={cn(
          "shrink-0",
          step === "done" || step === "skipped" ? "text-g-2" : "font-medium text-g-1",
          step === "failed" && "min-w-0 truncate text-destructive",
        )}
      >
        {label}
      </span>
      {step !== "skipped" && step !== "failed" && target && (
        <span className="min-w-0 truncate font-mono text-[11.5px] text-g-4">{target}</span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {paused && (
          <span key="paused" {...fade} className="text-[12px] text-g-3">
            Needs {app}
          </span>
        )}
        {(step === "running" || step === "done") && (
          <span key="via" {...fade} className="flex items-center gap-1.5 text-[12px]">
            <span className="text-g-2 [&_svg]:size-3.5">{logo}</span>
            {step === "done" && result && <span className="font-mono text-g-2">{result}</span>}
          </span>
        )}
      </span>
    </div>
  )
}

function AccessCard({
  agent,
  agentLogo,
  app,
  appColor,
  logo,
  scopes,
  waiting,
  error,
  onConnect,
  onSkip,
  heading,
  message,
  action,
  settings,
}: {
  agent: string
  agentLogo?: React.ReactNode
  app: string
  appColor?: string
  logo: React.ReactNode
  scopes: ConnectScope[]
  waiting: boolean
  error?: string
  onConnect: () => void
  onSkip?: () => void
  heading: string
  message: string
  action: string
  settings?: React.ReactNode
}) {
  const press = useAnimation(["highlight", "press"])
  const fade = useAnimation("fade")
  const link: Link = waiting ? "waiting" : "idle"
  const brand = appColor ? { backgroundColor: appColor } : undefined

  return (
    <div className="m-1 mt-0 rounded-[calc(var(--g-r-xl)-4px)] bg-background px-4 pt-5 pb-3 shadow-xs ring-1 ring-border/70">
      <div className="flex items-center justify-center">
        <span className="flex size-10 items-center justify-center overflow-hidden rounded-xl bg-secondary text-[15px] font-semibold text-g-1 ring-1 ring-border/70">
          {agentLogo ?? agent.slice(0, 1)}
        </span>
        <Handshake state={link} />
        <span
          className={cn(
            "flex size-10 items-center justify-center rounded-xl text-white ring-1 ring-white/15 [&_svg]:size-[18px]",
            !appColor && "bg-primary",
          )}
          style={brand}
        >
          {logo}
        </span>
      </div>

      <div className="mt-4 text-center">
        <p className="t-body-strong text-g-1">{heading}</p>
        <p className="mt-1 text-[13px] text-g-3">{message}</p>
      </div>

      <ul className="mt-4 flex flex-col gap-2 rounded-xl bg-foreground/[0.03] px-3 py-2.5 text-[12.5px] ring-1 ring-border/60">
        {scopes.map((scope) => (
          <li key={scope.label} className={cn("flex items-center gap-2", scope.denied ? "text-g-4" : "text-g-2")}>
            <span className="flex size-4 shrink-0 items-center justify-center text-g-4 [&_svg]:size-3.5">
              {scope.icon ?? <CheckIcon />}
            </span>
            <span className={cn(scope.denied && "line-through decoration-g-4/60")}>{scope.label}</span>
            {scope.denied && <span className="ml-auto shrink-0 text-[11px]">Not asked</span>}
          </li>
        ))}
      </ul>

      {settings && <div className="mt-3">{settings}</div>}

      <button
        type="button"
        aria-busy={waiting}
        disabled={waiting}
        onClick={onConnect}
        {...press}
        style={{ ...press.style, ...brand }}
        className={cn(
          "mt-4 flex h-10 w-full items-center justify-center rounded-full text-[14px] font-medium text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.16)] outline-hidden hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none",
          !appColor && "bg-primary",
        )}
      >
        <span key={link} {...fade} className="flex items-center gap-2 [&_svg]:size-4">
          {waiting ? (
            <>
              <RingSpinner />
              Waiting for {app}…
            </>
          ) : (
            <>
              {logo}
              {action}
            </>
          )}
        </span>
      </button>
      {error && !waiting && (
        <p role="alert" className="mt-2 text-center text-[12.5px] text-destructive">
          {error}
        </p>
      )}
      {onSkip && (
        <div className="mt-1 flex justify-center">
          <button
            type="button"
            disabled={waiting}
            onClick={onSkip}
            className="rounded-full px-3 py-1 text-[12.5px] text-g-3 outline-hidden transition-[color,background-color,opacity] duration-150 hover:bg-foreground/5 hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-0"
          >
            Not now
          </button>
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {waiting ? `Waiting for ${app}` : ""}
      </p>
    </div>
  )
}

/**
 * The line between the two tiles: dashed while it waits, dashes flowing
 * while the person approves at the app.
 */
function Handshake({ state }: { state: Link }) {
  return (
    <span className="relative mx-2 flex h-10 w-20 items-center justify-center">
      <svg aria-hidden="true" viewBox="0 0 80 40" fill="none" className="absolute inset-0 size-full">
        <line
          x1="2"
          x2="78"
          y1="20"
          y2="20"
          strokeDasharray="3 3"
          strokeLinecap="round"
          strokeWidth="1.5"
          className={cn("stroke-g-4/60", state === "waiting" && "ai-flow")}
        />
      </svg>
      <span className="relative flex size-6 items-center justify-center rounded-full bg-background text-g-3 ring-1 ring-border">
        <LockIcon className="size-3" />
      </span>
    </span>
  )
}

function StateIcon({ step }: { step: Step }) {
  const fade = useAnimation("fade")
  let icon: React.ReactNode = <RingSpinner />
  if (step === "done")
    icon = (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-3.5 text-primary">
        <path
          className="ai-draw"
          pathLength={1}
          d="M3.5 8.5 6.5 11.5 12.5 4.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.75"
        />
      </svg>
    )
  else if (step === "blocked" || step === "authorizing") icon = <PauseIcon className="size-3 fill-current text-g-3" />
  else if (step === "failed") icon = <XIcon className="size-3.5 text-destructive" />
  else if (step === "skipped") icon = <span className="size-1.5 rounded-full bg-g-4/60" />
  return (
    <span key={step} {...fade} className="flex items-center justify-center">
      {icon}
    </span>
  )
}
