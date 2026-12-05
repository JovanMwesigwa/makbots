import { Skeleton } from "@/components/ui/skeleton"

/**
 * Shown for a moment while a conversation loads: the header and the thread
 * while the route resolves, or (bare) just the thread, under a header that's
 * already there.
 */
export function ConversationSkeleton({ bare = false }: { bare?: boolean }) {
  const thread = (
    <div className="mx-auto flex w-full max-w-(--g-chat-measure) flex-1 flex-col gap-6 px-4 pt-8" aria-busy="true">
      <Skeleton className="ml-auto h-10 w-48 rounded-2xl" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  )
  if (bare) return thread
  return (
    <div className="flex h-full flex-col" aria-busy="true">
      <div className="flex h-[76px] shrink-0 items-center gap-3 border-b border-border px-4 md:px-6">
        <Skeleton className="size-10 rounded-full" />
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-3 w-36" />
        </div>
      </div>
    </div>
  )
}
