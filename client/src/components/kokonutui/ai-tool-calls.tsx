"use client"

/**
 * Ported from Kokonut UI's AI Tool Calls (MIT, https://kokonutui.com):
 * base-ui Collapsible instead of motion, the app's tokens and motion presets.
 *
 * The tools an agent used in a reply: a live list while they run, folded
 * into one line ("Used 3 tools") once they're done. Pass each AI SDK tool
 * part's state straight in:
 *
 *   <AIToolCalls calls={parts.map((part) => ({
 *     id: part.toolCallId,
 *     tool: getToolName(part),
 *     running: "Checking your calendar…",
 *     done: "Checked your calendar",
 *     detail: "Fri 4 Dec",
 *     state: part.state,
 *   }))} />
 */

import * as React from "react"
import { ChevronRightIcon, WrenchIcon } from "lucide-react"

import { RingSpinner, WaveText, useElapsed } from "@/components/kokonutui/ai-loading"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

/** The states an AI SDK tool part goes through. The `output-*` ones end a call. */
export type ToolCallState =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-error"
  | "output-denied"

export interface ToolCallItem {
  /** Stable across renders, e.g. the part's `toolCallId`. */
  id: string
  /** The tool's name, such as `calendar_list_events`. */
  tool: string
  /** While it runs, e.g. "Checking your calendar…". Defaults to the tool's name. */
  running?: string
  /** Once done, e.g. "Checked your calendar". Defaults to `running`. */
  done?: string
  /** The main argument: a query, a date, a token. */
  detail?: string
  /** A short result, e.g. "3 events". */
  result?: string
  state: ToolCallState
  /** Shown in place of the result when the call failed. */
  error?: string
  /** What it returned, opened from its row. */
  output?: string
  icon?: React.ReactNode
}

export interface AIToolCallsProps {
  calls: ToolCallItem[]
  className?: string
}

/** How long after the last call ends the list folds away. */
const FOLD_DELAY = 650
const SEPARATORS = /[_-]+/g

const ended = (state: ToolCallState) => state === "output-available" || state === "output-error" || state === "output-denied"
const failed = (call: ToolCallItem) => call.state === "output-error" || call.state === "output-denied" || Boolean(call.error)
const runningLabel = (call: ToolCallItem) => call.running ?? call.tool.replace(SEPARATORS, " ")

/**
 * Open while calls run; folds a beat after the last one ends. A reply that
 * was already done when it mounted (an older message) starts folded.
 */
function useFold(finished: boolean) {
  const [open, setOpen] = React.useState(!finished)
  const [wasFinished, setWasFinished] = React.useState(finished)
  if (wasFinished !== finished) {
    setWasFinished(finished)
    // A new call after the others ended: open again to show it.
    if (!finished) setOpen(true)
  }
  React.useEffect(() => {
    if (!finished || !open) return
    const fold = setTimeout(() => setOpen(false), FOLD_DELAY)
    return () => clearTimeout(fold)
    // Only folds on the way to done, not when someone opens a done list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished])
  return [open, setOpen] as const
}

export function AIToolCalls({ calls, className }: AIToolCallsProps) {
  const finished = calls.length > 0 && calls.every((call) => ended(call.state))
  const [open, setOpen] = useFold(finished)
  const seconds = useElapsed(!finished)
  const failures = calls.filter(failed).length
  const active = calls.find((call) => !ended(call.state))
  const summary = `Used ${calls.length} ${calls.length === 1 ? "tool" : "tools"}${failures ? `, ${failures} failed` : ""}`
  const fade = useAnimation("fade")

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("flex w-full flex-col", className)} data-state={finished ? "done" : "running"}>
      <CollapsibleTrigger
        disabled={!finished}
        className="group flex h-7 w-fit items-center gap-2 rounded-md t-label outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default"
      >
        {finished ? (
          <span {...fade} className="flex items-center">
            <IconStack calls={calls} />
          </span>
        ) : (
          <span className="flex size-5 items-center justify-center text-primary">
            <RingSpinner />
          </span>
        )}
        <span key={finished ? "used" : "working"} {...fade} className={cn(finished ? "text-g-2 group-hover:text-g-1" : "text-g-1", "transition-colors")}>
          {finished ? summary : <WaveText text={active ? runningLabel(active) : "Working"} />}
        </span>
        {!finished && seconds > 0 && <span className="font-mono text-[11.5px] text-g-4 tabular-nums">{seconds}s</span>}
        {finished && (
          <ChevronRightIcon aria-hidden="true" className="size-3.5 text-g-4 transition-transform duration-200 group-data-panel-open:rotate-90" />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-300 data-ending-style:h-0 data-starting-style:h-0">
        <ol className="ml-[9.5px] border-l border-border pt-1 pl-[18px]">
          {calls.map((call, index) => (
            <CallRow key={call.id} call={call} index={index} />
          ))}
        </ol>
      </CollapsibleContent>
      <p aria-live="polite" className="sr-only">
        {finished ? summary : active && runningLabel(active)}
      </p>
    </Collapsible>
  )
}

/** The calls' icons, overlapped, so the folded line reads at a glance. */
function IconStack({ calls }: { calls: ToolCallItem[] }) {
  return calls.slice(0, 5).map((call, i) => (
    <span
      key={call.id}
      className={cn(
        "-ml-1.5 flex size-5 items-center justify-center rounded-full ring-1 first:ml-0 [&_svg]:size-2.5",
        failed(call) ? "bg-destructive/10 text-destructive ring-destructive/30" : "bg-card text-primary ring-primary/20",
      )}
      style={{ zIndex: calls.length - i }}
    >
      {call.icon ?? <WrenchIcon />}
    </span>
  ))
}

function CallRow({ call, index }: { call: ToolCallItem; index: number }) {
  const running = !ended(call.state)
  const error = failed(call)
  const rise = useAnimation("rise", { index })
  const fade = useAnimation("fade")
  const trailing = running ? null : error ? (call.error ?? (call.state === "output-denied" ? "Denied" : "Failed")) : call.result
  const row = (
    <>
      <span className={cn("flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5", error ? "text-destructive" : "text-primary")}>
        {call.icon ?? <WrenchIcon />}
      </span>
      <span className={cn("shrink-0", running ? "text-g-1" : "text-g-2")}>
        {running ? <WaveText text={runningLabel(call)} /> : (call.done ?? runningLabel(call))}
      </span>
      {call.detail && <span className="min-w-0 truncate text-[12px] text-g-4">{call.detail}</span>}
      <span className="ml-auto flex min-w-0 shrink items-center gap-1.5 pl-2 text-[12px] tabular-nums">
        {running ? (
          <RingSpinner className="text-g-4" />
        ) : (
          trailing && (
            <span {...fade} className={cn("truncate", error ? "text-destructive" : "text-g-2")} title={trailing}>
              {trailing}
            </span>
          )
        )}
        {call.output && !running && (
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-g-4 transition-transform duration-200 group-data-panel-open/row:rotate-90" />
        )}
      </span>
    </>
  )
  if (!call.output || running) {
    return (
      <li {...rise} className="flex h-8 list-none items-center gap-2 text-[13px]" data-state={running ? "running" : call.state}>
        {row}
      </li>
    )
  }
  return (
    <li {...rise} className="list-none" data-state={call.state}>
      <Collapsible>
        <CollapsibleTrigger className="group/row flex h-8 w-full items-center gap-2 rounded-md text-left text-[13px] outline-none hover:bg-(--g-well) focus-visible:ring-2 focus-visible:ring-ring/40">
          {row}
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
          <pre className="mb-1.5 max-h-64 overflow-auto rounded-lg bg-foreground/5 px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap text-g-2 ring-1 ring-border">
            {call.output}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export default AIToolCalls
