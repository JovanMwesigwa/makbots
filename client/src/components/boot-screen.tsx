"use client"

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import { BrandMark } from "@/components/brand-mark"

/**
 * The screen the app opens on, like a desktop app's: Mak in the middle,
 * the crew spreading out round it and signals flowing in, as in a
 * session's live view. It's all CSS (globals.css, "boot screen"), so it
 * moves from the first bytes of the page, before any script has loaded.
 *
 * It stays until the app's first data is in (or the copy kept on this
 * device has filled it), then fades out. Once per load: moving between
 * pages never shows it again.
 */

/** Scout, analyst, risk manager and trader, in the live view's colours. */
const CREW = ["96 165 250", "192 132 252", "248 113 113", "52 211 153"]

/** Every loop repeats within this, so a boot screen drawn again picks up where the last one was. */
const PERIOD = 48_000

/** The cloud round Mak: specks laid out on a sunflower spiral, a few in the crew's colours. */
const DUST = Array.from({ length: 44 }, (_, i) => {
  const angle = i * 2.39996
  const distance = 30 + 84 * Math.sqrt((i + 0.5) / 44)
  return {
    x: (Math.cos(angle) * distance).toFixed(1),
    y: (Math.sin(angle) * distance).toFixed(1),
    size: (1.4 + (i % 3) * 0.6).toFixed(1),
    color: i % 6 === 3 ? CREW[i % CREW.length] : null,
    delay: ((i * 0.37) % 3.2).toFixed(2),
  }
})

/** Shortest showing, so the crew has spread out before it fades (ms since the page began). */
const AT_LEAST = 1300
/** Longest: past this the app shows whatever it has (it says itself when it's offline). */
const AT_MOST = 10_000

// For the whole page load, not one boot screen: drawn once, done once.
let drawnAt: number | null = null
let done = false
let ready = false
const readiness = new Set<() => void>()

/** Put inside what the boot screen covers: once that's on screen, the boot screen may go. */
export function BootReady() {
  React.useEffect(() => {
    ready = true
    readiness.forEach((tell) => tell())
  }, [])
  return null
}

function useReady() {
  return React.useSyncExternalStore(
    (tell) => {
      readiness.add(tell)
      return () => readiness.delete(tell)
    },
    () => ready,
    () => false,
  )
}

export function BootScreen({ fallback = null }: { fallback?: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null)
  const client = useQueryClient()
  const isReady = useReady()
  const [phase, setPhase] = React.useState<"on" | "leaving" | "gone">(() => (done ? "gone" : "on"))
  // Drawn again (a redirect, another layout): no second entrance, and the loops carry on.
  const [again] = React.useState(() => drawnAt !== null)

  const timed = React.useRef(false)
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el || timed.current) return
    timed.current = true
    const now = Number(document.timeline.currentTime ?? performance.now())
    if (drawnAt === null) {
      // The first one, from the server's page, has been moving since it was painted.
      const started = el.getAnimations({ subtree: true })[0]?.startTime
      drawnAt = typeof started === "number" ? started : now
    } else el.style.setProperty("--boot-t", String(Math.round(now - drawnAt) % PERIOD))
  }, [])

  React.useEffect(() => {
    if (phase !== "on" || !isReady) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const leave = () => {
      done = true
      setPhase("leaving")
    }
    const cache = client.getQueryCache()
    // Done when nothing on screen is still waiting for its first data; a
    // moment's grace lets the pages' own requests start.
    const check = () => {
      clearTimeout(timer)
      const waiting = cache
        .getAll()
        .some((query) => query.state.status === "pending" && query.state.fetchStatus === "fetching")
      if (!waiting) timer = setTimeout(leave, Math.max(250, again ? 0 : AT_LEAST - performance.now()))
    }
    const stop = cache.subscribe(check)
    check()
    const cap = setTimeout(leave, AT_MOST)
    return () => {
      stop()
      clearTimeout(timer)
      clearTimeout(cap)
    }
  }, [phase, isReady, client, again])

  React.useEffect(() => {
    if (phase !== "leaving") return
    const timer = setTimeout(() => setPhase("gone"), 500)
    return () => clearTimeout(timer)
  }, [phase])

  if (phase === "gone") return fallback
  return (
    <div
      ref={box}
      className="boot"
      role="status"
      aria-label="Opening Makbots"
      data-again={again || undefined}
      data-leaving={phase === "leaving" || undefined}
    >
      <div className="boot-orb" aria-hidden>
        <span className="boot-glow" />
        {[0, 1, 2].map((i) => (
          <span key={i} className="boot-ripple" style={{ "--i": i } as React.CSSProperties} />
        ))}
        <span className="boot-track" />
        <span className="boot-dust">
          {DUST.map((d, i) => (
            <i
              key={i}
              style={
                {
                  "--x": `${d.x}px`,
                  "--y": `${d.y}px`,
                  "--s": `${d.size}px`,
                  "--d": `${d.delay}s`,
                  ...(d.color && { "--c": d.color }),
                } as React.CSSProperties
              }
            />
          ))}
        </span>
        <span className="boot-crew">
          {CREW.map((color, n) => (
            <span key={color} className="boot-arm" style={{ "--a": `${45 + n * 90}deg`, "--c": color, "--n": n } as React.CSSProperties}>
              <span className="boot-line" />
              <span className="boot-signals">
                <span className="boot-signal" />
                <span className="boot-signal" style={{ "--k": 1 } as React.CSSProperties} />
              </span>
              <span className="boot-agent" />
            </span>
          ))}
        </span>
        <span className="boot-core">
          <span className="boot-mark">
            <BrandMark className="size-10" />
          </span>
        </span>
      </div>
      <p className="boot-word">Makbots</p>
    </div>
  )
}
