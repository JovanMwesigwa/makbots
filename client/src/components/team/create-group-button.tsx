"use client"

import Link from "next/link"
import { PlusIcon, UsersIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * One pill, split: "Create group" (a new group chat, with the agents the
 * user picks), and beside it a plus that hires an agent. Only admins hire,
 * so for members it's just "Create group".
 */
export function CreateGroupButton({ className }: { className?: string }) {
  const { role } = useWorkspace()
  const hires = role === "ADMIN"
  return (
    <div className={cn("flex items-stretch rounded-full", className)}>
      <Button
        className={cn("h-full flex-1 rounded-l-full pl-4", hires ? "rounded-r-none pr-3" : "rounded-r-full pr-4")}
        nativeButton={false}
        render={<Link href="/team/new" />}
      >
        <UsersIcon data-icon="inline-start" />
        Create group
      </Button>
      {hires && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label="Hire an agent"
                className="h-full rounded-l-none rounded-r-full border-l border-white/25 pr-3.5 pl-3"
                nativeButton={false}
                render={<Link href="/settings/agents/new" />}
              />
            }
          >
            <PlusIcon />
          </TooltipTrigger>
          <TooltipContent>Hire an agent</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}
