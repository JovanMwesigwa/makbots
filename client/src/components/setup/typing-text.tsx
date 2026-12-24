"use client"

import * as React from "react"

import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { cn } from "@/lib/utils"

/**
 * Text typed out a few letters at a time, with a caret, after `delay` ms.
 * The whole text is laid out (unseen) from the start, so nothing below moves
 * as it types. Shown whole straight away when motion is reduced, and, with
 * `once`, when this device has seen it typed out before (a reload doesn't
 * type it again).
 */
export function TypingText({
  text,
  delay = 0,
  /** Letters a second. */
  speed = 40,
  onDone,
  /** A name to remember it by: typed once on this device, then shown whole. */
  once,
  className,
}: {
  text: string
  delay?: number
  speed?: number
  onDone?: () => void
  once?: string
  className?: string
}) {
  const seen = useSeen(once)
  const reduced = useReducedMotion() || seen
  // How much of which text is out (a new text starts again from nothing).
  const [typed, setTyped] = React.useState({ text, at: 0 })
  const shown = typed.text === text ? typed.at : 0
  const done = reduced || shown >= text.length
  const finished = React.useEffectEvent(() => onDone?.())

  React.useEffect(() => {
    if (reduced) {
      finished()
      return
    }
    let timer: ReturnType<typeof setTimeout>
    let at = 0
    const tick = () => {
      // A word's worth of letters at a time reads more like typing than a steady drip.
      at = Math.min(text.length, at + 1 + Math.floor(Math.random() * 3))
      setTyped({ text, at })
      if (at < text.length) timer = setTimeout(tick, (1000 / speed) * (text[at - 1] === "." ? 6 : 2))
      else {
        if (once) remember(once)
        finished()
      }
    }
    timer = setTimeout(tick, delay)
    return () => clearTimeout(timer)
  }, [text, delay, speed, reduced, once])

  return (
    <span className={cn("grid", className)}>
      <span aria-hidden="true" className="invisible col-start-1 row-start-1">
        {text}
      </span>
      <span className="col-start-1 row-start-1" aria-label={text}>
        <span aria-hidden="true">
          {done ? text : text.slice(0, shown)}
          {!done && <span className="typing-caret" />}
        </span>
      </span>
    </span>
  )
}

const PREFIX = "makbots:typed:"

function remember(name: string) {
  try {
    localStorage.setItem(PREFIX + name, "1")
  } catch {
    // Storage off (private mode): it types again next time.
  }
}

/** Whether this device has typed `name` out before. False on the server. */
function useSeen(name: string | undefined) {
  return React.useSyncExternalStore(
    noop,
    () => {
      if (!name) return false
      try {
        return localStorage.getItem(PREFIX + name) === "1"
      } catch {
        return false
      }
    },
    () => false,
  )
}

const noop = () => () => {}
