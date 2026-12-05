"use client"

/**
 * Ported from Kokonut UI's AI Loading State (MIT, https://kokonutui.com):
 * base-ui Collapsible instead of motion, the app's tokens and motion presets.
 *
 * What an agent is doing, step by step, while it works:
 *
 *   <AILoadingState steps={[
 *     { id: "read", label: "Reading your calendar", status: "done" },
 *     { id: "plan", label: "Finding a free slot", status: "running" },
 *   ]} />
 *
 * One step (or none) is a single line: <AILoadingState label="Thinking" />.
 */

import * as React from "react"
import { ChevronDownIcon } from "lucide-react"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export type AgentStepStatus = "pending" | "running" | "done" | "error"

export interface AgentStep {
  id: string
  label: string
  status: AgentStepStatus
  /** Log lines for the step. The running step shows the latest ones. */
  detail?: string[]
}

const LINE_HEIGHT = 24
const VISIBLE_LINES = 3

/** A label whose letters pulse in a wave, for whatever is running now. */
export function WaveText({ text }: { text: string }) {
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="ai-wave">
        {Array.from(text).map((char, i) => (
          <span key={i} className="whitespace-pre" style={{ "--i": i } as React.CSSProperties}>
            {char}
          </span>
        ))}
      </span>
    </>
  )
}

/** A thin ring spinning, in the current colour. */
export function RingSpinner({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={cn("size-3.5 motion-safe:animate-spin", className)} style={{ animationDuration: "0.8s" }}>
      <circle cx="8" cy="8" r="6.25" strokeWidth="1.5" className="stroke-current opacity-15" />
      <path d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25" strokeLinecap="round" strokeWidth="1.5" className="stroke-current" />
    </svg>
  )
}

/** Pending dot, running ring, a check that draws itself, or a cross. */
export function StepIcon({ status, className }: { status: AgentStepStatus; className?: string }) {
  const fade = useAnimation("fade")
  return (
    <span className={cn("relative flex size-4 shrink-0 items-center justify-center", className)}>
      <span key={status} {...fade} className="absolute inset-0 flex items-center justify-center">
        {status === "pending" && <span className="size-1.5 rounded-full bg-g-4/60" />}
        {status === "running" && <RingSpinner className="text-primary" />}
        {status === "done" && (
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
        )}
        {status === "error" && (
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-3.5 text-destructive">
            <path d="M4.5 4.5l7 7m0-7-7 7" stroke="currentColor" strokeLinecap="round" strokeWidth="1.75" />
          </svg>
        )}
      </span>
    </span>
  )
}

/** The running step's latest log lines, scrolling up as new ones arrive. */
function StepLog({ lines }: { lines: string[] }) {
  const offset = Math.max(0, lines.length - VISIBLE_LINES)
  const masked = lines.length > VISIBLE_LINES - 1
  const mask = masked ? "linear-gradient(to bottom, rgb(0 0 0 / 0.25), black 70%)" : undefined
  return (
    <div
      aria-hidden="true"
      className="relative overflow-hidden font-mono text-xs transition-[height] duration-200"
      style={{ height: LINE_HEIGHT * Math.min(lines.length, VISIBLE_LINES), maskImage: mask, WebkitMaskImage: mask }}
    >
      <div className="transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `translateY(${-offset * LINE_HEIGHT}px)` }}>
        {lines.map((line, index) => (
          <LogLine key={`${index}-${line}`} index={index} line={line} />
        ))}
      </div>
    </div>
  )
}

function LogLine({ index, line }: { index: number; line: string }) {
  const fade = useAnimation("fade")
  return (
    <div {...fade} className="flex items-center gap-2 text-g-3" style={{ ...fade.style, height: LINE_HEIGHT }}>
      <span className="w-4 text-right text-g-4 tabular-nums select-none">{index + 1}</span>
      <span className="truncate">{line}</span>
    </div>
  )
}

const formatDuration = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${(seconds % 60).toString().padStart(2, "0")}s`

/** Seconds since `active` turned on, ticking while it stays on. */
export function useElapsed(active: boolean) {
  const [seconds, setSeconds] = React.useState(0)
  React.useEffect(() => {
    if (!active) return
    const start = Date.now()
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 500)
    return () => {
      clearInterval(id)
      setSeconds(0)
    }
  }, [active])
  return seconds
}

const LABEL_COLORS: Record<AgentStepStatus, string> = {
  pending: "text-g-4",
  running: "text-g-1",
  done: "text-g-3",
  error: "text-destructive",
}

function StepRow({ step, index, isLast }: { step: AgentStep; index: number; isLast: boolean }) {
  const rise = useAnimation("rise", { index })
  return (
    <li {...rise} className="relative flex gap-3 pt-3">
      {/* The rail between icons fills in as each step completes. */}
      {!isLast && (
        <span aria-hidden="true" className="absolute top-[30px] bottom-[-10px] left-[7.5px] w-px overflow-hidden bg-border">
          <span
            className={cn(
              "block size-full origin-top bg-primary/50 transition-transform duration-500",
              step.status === "done" ? "scale-y-100" : "scale-y-0",
            )}
          />
        </span>
      )}
      <StepIcon status={step.status} />
      <div className="-mt-0.5 min-w-0 flex-1">
        <p className={cn("min-w-0 truncate t-body transition-colors duration-200", LABEL_COLORS[step.status])}>
          {step.status === "running" ? <WaveText text={step.label} /> : step.label}
        </p>
        {step.status === "running" && step.detail?.length ? (
          <div className="mt-1">
            <StepLog lines={step.detail} />
          </div>
        ) : null}
      </div>
    </li>
  )
}

export interface AILoadingStateProps {
  /** The agent's steps, in order; update them as work progresses. */
  steps?: AgentStep[]
  /** A single running line, when there are no steps to show. */
  label?: string
  /** Collapse the list once every step is done. Defaults to true. */
  collapseWhenDone?: boolean
  className?: string
}

export function AILoadingState({ steps = [], label = "Thinking", collapseWhenDone = true, className }: AILoadingStateProps) {
  const running = steps.find((step) => step.status === "running")
  const failed = steps.find((step) => step.status === "error")
  const isDone = steps.length > 0 && steps.every((step) => step.status === "done")
  const isActive = steps.length <= 1 ? !isDone && !failed : Boolean(running)
  const seconds = useElapsed(isActive)
  const fade = useAnimation("fade")

  // Open while working; folds away once everything is done, until opened
  // again. Synced during render, so a list that mounts done starts folded.
  const shouldCollapse = isDone && collapseWhenDone
  const [isOpen, setIsOpen] = React.useState(!shouldCollapse)
  const [wasCollapsed, setWasCollapsed] = React.useState(shouldCollapse)
  if (wasCollapsed !== shouldCollapse) {
    setWasCollapsed(shouldCollapse)
    setIsOpen(!shouldCollapse)
  }

  let title = running?.label ?? steps[0]?.label ?? label
  if (failed) title = `Stopped at: ${failed.label}`
  else if (isDone) title = steps.length > 1 ? `Done · ${steps.length} steps` : "Done"

  const elapsed = isActive && seconds > 0 && <span className="t-meta text-g-4 tabular-nums">{formatDuration(seconds)}</span>

  // One line: a spinner and what it's doing.
  if (steps.length <= 1) {
    const status = steps[0]?.status ?? "running"
    return (
      <div {...fade} className={cn("flex h-7 items-center gap-2 t-label text-g-2", className)}>
        <StepIcon status={status} />
        <output className="min-w-0 truncate">{status === "running" ? <WaveText text={title} /> : title}</output>
        {elapsed}
      </div>
    )
  }

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className={cn("w-full max-w-sm", className)}>
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-1 text-left t-label text-g-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
        {/* <output> is a live region: the current step is announced as it changes. */}
        <output className="min-w-0 truncate">{title}</output>
        {elapsed}
        <ChevronDownIcon
          aria-hidden="true"
          className="ml-auto size-4 text-g-4 transition-transform duration-200 group-hover:text-g-2 group-data-panel-open:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
        <ol>
          {steps.map((step, i) => (
            <StepRow key={step.id} step={step} index={i} isLast={i === steps.length - 1} />
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  )
}

export default AILoadingState
