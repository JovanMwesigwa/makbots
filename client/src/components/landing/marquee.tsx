import { cn } from "@/lib/utils"

/**
 * A row that slides by forever (landing.css): its items twice over, so it
 * loops without a seam; pauses under the cursor, edges fade out.
 */
export function Marquee({
  children,
  speed = 40,
  reverse = false,
  className,
}: {
  children: React.ReactNode
  /** Seconds for one full pass. */
  speed?: number
  reverse?: boolean
  className?: string
}) {
  const style = { "--speed": `${speed}s` } as React.CSSProperties
  return (
    <div className={cn("lp-marquee mx-auto py-2", className)} data-reverse={reverse || undefined}>
      <div className="lp-marquee-track" style={style}>
        {children}
      </div>
      <div className="lp-marquee-track" style={style} aria-hidden="true">
        {children}
      </div>
    </div>
  )
}
