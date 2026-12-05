"use client"

import * as React from "react"

import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { MAX_STAGGER_ITEMS, MOTION, type MotionPreset } from "@/lib/motion"

export interface AnimationOptions {
  /** Position in a list that appears together; adds the preset's stagger. */
  index?: number
  /** Extra delay before an enter animation, in ms. */
  delay?: number
  /** Turn the animation off (e.g. for an item that is already on screen). */
  disabled?: boolean
}

export interface AnimationProps {
  "data-motion"?: string
  style?: React.CSSProperties
}

/**
 * Motion for one element, from the presets in src/lib/motion.ts. Spread the
 * result onto the element:
 *
 *   const motion = useAnimation(["highlight", "press"])
 *   <button {...motion} />
 *
 *   const motion = useAnimation("rise", { index })   // staggered list item
 *
 * Returns a `data-motion` attribute that globals.css keys its keyframes and
 * hover/press rules on, and the CSS variables those rules read (duration,
 * easing, scale, delay) plus a composed `transition`. When the reader prefers
 * reduced motion, only colour-only presets are kept.
 */
export function useAnimation(
  preset: MotionPreset | MotionPreset[],
  { index = 0, delay = 0, disabled = false }: AnimationOptions = {},
): AnimationProps {
  const reduced = useReducedMotion()
  const key = Array.isArray(preset) ? preset.join(" ") : preset

  return React.useMemo(() => {
    if (disabled) return {}
    const names = key.split(" ") as MotionPreset[]
    const active = names.filter((name) => {
      const p = MOTION[name]
      return !reduced || (p.kind === "interact" && "safeWhenReduced" in p && p.safeWhenReduced)
    })
    if (active.length === 0) return {}

    const style: Record<string, string> = {}
    const transitions: string[] = []
    for (const name of active) {
      const p = MOTION[name]
      style[`--m-${name}-duration`] = `${p.duration}ms`
      style[`--m-${name}-ease`] = p.ease
      if ("scale" in p && p.scale !== undefined) style[`--m-${name}-scale`] = String(p.scale)
      if (p.kind === "enter") {
        const stagger = "stagger" in p && p.stagger ? p.stagger : 0
        style["--m-delay"] = `${delay + Math.min(index, MAX_STAGGER_ITEMS) * stagger}ms`
      }
      if (p.kind === "ambient") style[`--m-${name}-delay`] = `${delay}ms`
      if (p.kind === "interact") {
        if ("delay" in p && p.delay !== undefined) style[`--m-${name}-delay`] = `${p.delay}ms`
        for (const property of p.properties) transitions.push(`${property} ${p.duration}ms ${p.ease}`)
      }
    }
    if (transitions.length > 0) style.transition = transitions.join(", ")

    return { "data-motion": active.join(" "), style: style as React.CSSProperties }
  }, [key, index, delay, disabled, reduced])
}
