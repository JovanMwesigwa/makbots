"use client"

import { useAnimation } from "@/hooks/use-animation"
import { STATUS_LABEL, type AgentStatus } from "@/lib/agents"

/** Dot + label on the status's soft colour. Colours come from globals.css. */
export function StatusPill({ status }: { status: AgentStatus }) {
  // A working agent's dot breathes.
  const pulse = useAnimation("pulse", { disabled: status !== "working" })
  return (
    <span className="status-pill" data-status={status} {...pulse}>
      <span className="status-dot" aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  )
}

/** Just the dot, for dense lists like the sidebar. */
export function StatusDot({ status }: { status: AgentStatus }) {
  return (
    <span data-status={status} className="flex">
      <span className="status-dot" />
      <span className="sr-only">{STATUS_LABEL[status]}</span>
    </span>
  )
}
