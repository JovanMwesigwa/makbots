"use client"

/**
 * Ported from Kokonut UI's AI Handoff (MIT, https://kokonutui.com): no
 * motion (the app's presets and CSS), the app's tokens, the agents' own
 * avatars instead of outside images, no queue, and no demo: it's always
 * driven by a real handoff, here between agents.
 *
 * An agent passing a task to a teammate in the chat: who takes it, and what
 * they're told ("they'll see this, so you won't repeat yourself"), folding
 * to a line once they've joined. `AIHandoffJoined` marks where they come in.
 *
 *   <AIHandoff
 *     to={{ name: "Tuki", role: "Operations", avatar: <AgentAvatar … /> }}
 *     shared={["Add the call with Ana on Friday at 15:00", "Ana: ana@example.com"]}
 *     status="handing"
 *   />
 *   <AIHandoffJoined name="Tuki" avatar={<AgentAvatar … />} from="Nori" />
 */

import * as React from "react"
import { UsersIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export interface HandoffAgent {
  name: string
  /** What they do, e.g. "Operations". */
  role?: string
  /** Their avatar, about 24px (their initial when left out). */
  avatar?: React.ReactNode
}

/** `handing`: passed over, the teammate about to reply; `joined`: they've replied; `failed`: they couldn't. */
export type HandoffStatus = "handing" | "joined" | "failed"

export interface AIHandoffProps {
  to: HandoffAgent
  /** What the teammate is told: the task, then the details. */
  shared: string[]
  status: HandoffStatus
  className?: string
}

export function AIHandoff({ to, shared, status, className }: AIHandoffProps) {
  const fade = useAnimation("fade")
  const open = status === "handing"
  return (
    <div data-state={status} className={cn("w-full max-w-md", className)}>
      <div className="rounded-(--g-r-xl) bg-foreground/[0.04] p-1 ring-1 ring-border/50">
        {open ? (
          <div key="card" {...fade}>
            <div className="flex h-8 items-center gap-2 px-3 text-[12px] text-g-3">
              <UsersIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">
                Handing over to <span className="font-medium text-g-2 capitalize">{to.name}</span>
                {to.role && <span> · {to.role}</span>}
              </span>
              <span className="ml-auto shrink-0">
                <span className="capitalize">{to.name}</span> is joining
              </span>
            </div>
            <div className="rounded-[calc(var(--g-r-xl)-4px)] bg-background shadow-xs ring-1 ring-border/70">
              {shared.length > 0 && (
                <>
                  <p className="px-3.5 pt-3 text-[11.5px] font-medium text-g-4">They&apos;ll see this, so you won&apos;t repeat yourself</p>
                  <ul className="flex flex-col gap-1.5 px-3.5 pt-2 pb-3 text-[13px]">
                    {shared.map((item, i) => (
                      <li key={`${i}-${item}`} className="flex items-start gap-2.5 text-g-2">
                        <DrawnCheck delay={250 + i * 220} />
                        <span className="min-w-0">{item}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className={cn("flex items-center gap-2.5 px-3.5 py-2.5", shared.length > 0 && "border-t border-border/60")}>
                <Face agent={to} ring />
                <span className="min-w-0 flex-1 truncate text-[12px] text-g-3">
                  <span className="capitalize">{to.name}</span> is picking it up
                </span>
                <RingSpinner className="text-g-3" />
              </div>
            </div>
          </div>
        ) : (
          <div key="folded" {...fade} className="flex h-9 items-center gap-2 px-3 text-[12.5px] text-g-3">
            <UsersIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              {status === "joined" ? (
                <>
                  Handed over to <span className="capitalize">{to.name}</span>
                  {shared.length > 1 && ` with ${shared.length - 1} ${shared.length === 2 ? "detail" : "details"}`}
                </>
              ) : (
                <>
                  <span className="capitalize">{to.name}</span> couldn&apos;t take it over
                </>
              )}
            </span>
          </div>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {open ? `Handing over to ${to.name}` : ""}
      </p>
    </div>
  )
}

/** Where a teammate comes into the chat: "— Tuki joined, handed over by Nori —". */
export function AIHandoffJoined({ name, avatar, from, className }: { name: string; avatar?: React.ReactNode; from?: string; className?: string }) {
  const fade = useAnimation("fade")
  return (
    <div {...fade} className={cn("flex items-center gap-3 text-[12px] text-g-3", className)}>
      <span className="h-px flex-1 bg-border/70" />
      <span className="flex items-center gap-2">
        <Face agent={{ name, avatar }} small />
        <span>
          <span className="font-medium text-g-2 capitalize">{name}</span> joined
          {from && (
            <>
              , handed over by <span className="capitalize">{from}</span>
            </>
          )}
        </span>
      </span>
      <span className="h-px flex-1 bg-border/70" />
    </div>
  )
}

function Face({ agent, ring = false, small = false }: { agent: HandoffAgent; ring?: boolean; small?: boolean }) {
  return (
    <span
      title={agent.name}
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/15 font-semibold text-primary [&>*]:size-full",
        small ? "size-5 text-[9px]" : "size-6 text-[10px]",
        ring && "ring-2 ring-background",
      )}
    >
      {agent.avatar ?? agent.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

function DrawnCheck({ delay }: { delay: number }) {
  return (
    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/10">
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-2.5 text-primary">
        <path
          className="ai-draw"
          pathLength={1}
          d="M3.5 8.5l3 3 6-7"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.5"
          style={{ animationDelay: `${delay}ms` }}
        />
      </svg>
    </span>
  )
}
