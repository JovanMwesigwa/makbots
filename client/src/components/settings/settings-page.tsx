"use client"

import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { useAnimation } from "@/hooks/use-animation"

/**
 * The app's pages share one compact scale, as the chat does: page title
 * t-title, its line t-side; section and card titles, and row names, t-label;
 * text t-side, details t-meta. Groups 24px apart (gap-6); rows px-4 py-3.
 */
const PAGE = "mx-auto flex w-full max-w-[880px] flex-col gap-6 px-4 md:px-8"

/** A settings section: its title, one line of context, then its groups. */
export function SettingsPage({
  title,
  description,
  action,
  children,
}: {
  title: string
  description: string
  /** A button beside the title (e.g. "Hire an agent"). */
  action?: React.ReactNode
  children: React.ReactNode
}) {
  const rise = useAnimation("rise")
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Phones: the sidebar is a drawer, so give it a way in. */}
      <div className="flex h-12 shrink-0 items-center border-b border-border px-3 md:hidden">
        <SidebarTrigger />
        <span className="ml-2 t-label text-g-1">{title}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`${PAGE} pt-6 pb-16 md:pt-8`} {...rise}>
          <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h1 className="t-title text-g-1">{title}</h1>
              <p className="t-side text-g-3">{description}</p>
            </div>
            {action && <div className="shrink-0">{action}</div>}
          </header>
          {children}
        </div>
      </div>
    </div>
  )
}

/** Placeholder while a settings page's data loads. */
export function SettingsPageSkeleton({ title }: { title: string }) {
  return (
    <div className={`${PAGE} pt-6 pb-16 md:pt-8`} aria-busy="true">
      <header className="flex flex-col gap-1">
        <h1 className="t-title text-g-1">{title}</h1>
      </header>
      <Skeleton className="h-40 w-full rounded-[var(--g-r-xl)]" />
    </div>
  )
}
