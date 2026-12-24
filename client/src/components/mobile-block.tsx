import { MonitorIcon } from "lucide-react"

/**
 * Covers the whole site on phones and small tablets: makbots is built for a
 * desktop screen. Pure CSS (a touch screen under 1024px wide), so it's
 * there from the first paint, and a narrow desktop window (a mouse) is
 * never blocked.
 */
export function MobileBlock() {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mobile-block-title"
      className="fixed inset-0 z-[200] hidden items-center justify-center bg-background p-6 pointer-coarse:max-lg:flex"
    >
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <MonitorIcon className="size-7" />
        </span>
        <h1 id="mobile-block-title" className="t-title text-g-1">
          Best viewed on desktop
        </h1>
        <p className="t-body text-g-3">
          Makbots is built for a bigger screen, and isn&apos;t ready for mobile yet. Open it on your laptop or desktop
          computer to continue.
        </p>
      </div>
    </div>
  )
}
