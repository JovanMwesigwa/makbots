import { Skeleton } from "@/components/ui/skeleton"

/** The app's frame while the workspace loads: sidebar panel + content sheet. */
export function AppShellSkeleton() {
  return (
    <div className="flex h-dvh gap-4 p-4" aria-busy="true" aria-label="Loading">
      <div className="hidden w-[288px] shrink-0 flex-col gap-3 rounded-[var(--g-r-xl)] bg-(--g-glass-milk) p-3 shadow-(--g-sh-shell) md:flex">
        <Skeleton className="h-[34px] w-full rounded-[var(--g-r-ctl)]" />
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 p-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-36" />
            </div>
          </div>
        ))}
      </div>
      <div className="flex-1 rounded-[var(--g-r-xl)] bg-(--g-canvas) shadow-(--g-sh-shell)" />
    </div>
  )
}
