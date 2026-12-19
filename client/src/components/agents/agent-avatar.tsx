"use client"

import { cn } from "cn"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useAnimation } from "@/hooks/use-animation"
import { avatarSrc } from "@/lib/agents"

const WORKING_BEAT_MS = 3600

/** A steady offset per agent (0-3s in 600ms steps), so working agents hop out of sync. */
function beatOffset(name: string): number {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (hash % (WORKING_BEAT_MS / 600)) * 600
}

/**
 * An agent's character, no tile behind it. Size via className.
 * `working`: a small hop every few seconds, to show the agent is at work.
 */
export function AgentAvatar({
  name,
  avatar,
  className,
  working = false,
  beatDelay,
}: {
  name: string
  /** The agent's character (Agent.avatar); without it, a character its name matches. */
  avatar?: string | null
  className?: string
  working?: boolean
  /** Start of this avatar's beat in ms; defaults to an offset from its name. */
  beatDelay?: number
}) {
  const motion = useAnimation("working", { delay: beatDelay ?? beatOffset(name), disabled: !working })
  return (
    <Avatar data-shape="character" className={className} {...motion}>
      {avatarSrc(name, avatar) && <AvatarImage src={avatarSrc(name, avatar)!} alt="" />}
      <AvatarFallback>{name.charAt(0).toUpperCase()}</AvatarFallback>
    </Avatar>
  )
}

/**
 * A group's picture: its first three members' characters, overlapping
 * (two side by side, one below); one member fills it.
 */
export function AgentAvatarStack({
  agents,
  className,
  working = false,
}: {
  agents: { name: string; avatar?: string | null }[]
  className?: string
  /** At work, each hopping on its own beat: all of them, or just those named. */
  working?: boolean | readonly string[]
}) {
  const shown = agents.slice(0, 3)
  const spots =
    shown.length === 1
      ? ["inset-0 size-full"]
      : shown.length === 2
        ? ["top-0 left-0 size-[70%]", "right-0 bottom-0 size-[70%]"]
        : ["top-0 left-0 size-[58%]", "top-0 right-0 size-[58%]", "bottom-0 left-[21%] size-[58%]"]
  return (
    <span className={cn("relative flex shrink-0", className)}>
      {shown.map((agent, index) => (
        <AgentAvatar
          key={agent.name}
          name={agent.name}
          avatar={agent.avatar}
          className={cn("absolute", spots[index])}
          working={working === true || (Array.isArray(working) && working.includes(agent.name))}
        />
      ))}
    </span>
  )
}
