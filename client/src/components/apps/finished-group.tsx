"use client"

import { ChevronRightIcon } from "lucide-react"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/**
 * What's over (closed bets, finished strategies, filled orders), folded
 * under its heading so it's told apart from what's still going: closed
 * unless there's nothing going (then there's nothing to tell it from).
 */
export function FinishedGroup({
  title,
  aside,
  active,
  className,
  headerClassName,
  children,
}: {
  /** "Closed · latest 3". */
  title: React.ReactNode
  /** On the right of the heading, e.g. the total result. */
  aside?: React.ReactNode
  /** How many are still going beside it. */
  active: number
  className?: string
  headerClassName?: string
  children: React.ReactNode
}) {
  return (
    <Collapsible defaultOpen={active === 0} className={cn("flex flex-col", className)}>
      <CollapsibleTrigger
        className={cn(
          "group flex w-full items-center gap-1.5 text-left outline-none transition-colors hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/40",
          headerClassName,
        )}
      >
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform duration-200 group-data-panel-open:rotate-90"
        />
        <span>{title}</span>
        {aside != null && <span className="ml-auto tabular-nums">{aside}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-300 data-ending-style:h-0 data-starting-style:h-0">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
