import { EARLY_ACCESS } from "@/lib/early-access"

/**
 * "Early access": a small pill at the top of the window, where the desktop
 * app's update banner shows (that one covers it while it's up). Clicks go
 * through it, so it never gets in the way. Gone once EARLY_ACCESS is off.
 */
export function EarlyAccessNote() {
  if (!EARLY_ACCESS) return null
  return (
    <div
      role="note"
      className="pointer-events-none fixed top-2 left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-full bg-(--g-glass-pop) px-3 py-1 text-[11.5px] leading-4 text-g-2 shadow-(--g-sh-pop) backdrop-blur-xl select-none"
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span className="truncate">
        <span className="font-semibold text-g-1">Early access</span>
        <span className="text-g-3"> · Things may change or break. Trading is on paper for now.</span>
      </span>
    </div>
  )
}
