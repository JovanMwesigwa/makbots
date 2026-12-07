"use client"

import { Columns2Icon, UsersIcon, XIcon } from "lucide-react"

import { AgentAvatar, AgentAvatarStack } from "@/components/agents/agent-avatar"
import { TEAM } from "@/components/agents/use-split"
import { useWorkspace } from "@/components/agents/use-workspace"
import { useTeamChat } from "@/components/team/use-team-chat"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { displayName } from "@/lib/agents"
import { useSessionStore } from "@/stores/session-store"

const ITEM = "gap-2.5 px-2.5 py-2"

/** Opens another chat beside this one (`current`: an agent's id, or TEAM). Wide screens only. */
export function SplitButton({ current }: { current: string }) {
  const { agents } = useWorkspace()
  const team = useTeamChat()
  const setSplit = useSessionStore((s) => s.setSplit)
  const others = agents.filter((a) => a.id !== current)
  const withTeam = current !== TEAM && !!team.chat
  if (!others.length && !withTeam) return null

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="Split view" className="hidden md:inline-flex" />}
            />
          }
        >
          <Columns2Icon />
        </TooltipTrigger>
        <TooltipContent>Split view</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="max-h-80 w-60 overflow-y-auto p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2.5 py-1.5">Open beside</DropdownMenuLabel>
          {withTeam && team.chat && (
            <DropdownMenuItem className={ITEM} onClick={() => setSplit(TEAM)}>
              {team.members.length ? (
                <AgentAvatarStack agents={team.members} className="size-6" />
              ) : (
                <UsersIcon />
              )}
              <span className="min-w-0 flex-1 truncate">{team.chat.name}</span>
            </DropdownMenuItem>
          )}
          {others.map((a) => (
            <DropdownMenuItem key={a.id} className={ITEM} onClick={() => setSplit(a.id)}>
              <AgentAvatar name={a.name} avatar={a.avatar} className="size-6" />
              <span className="min-w-0 flex-1 truncate">{displayName(a.name)}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Closes the chat beside the page's. */
export function CloseSplitButton() {
  const setSplit = useSessionStore((s) => s.setSplit)
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="Close split view" onClick={() => setSplit(null)} />}
      >
        <XIcon />
      </TooltipTrigger>
      <TooltipContent>Close</TooltipContent>
    </Tooltip>
  )
}
