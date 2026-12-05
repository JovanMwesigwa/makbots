/**
 * Motion presets: the one place animation timing lives.
 *
 * Every animated element gets its motion through `useAnimation(preset)`
 * (src/hooks/use-animation.ts), which turns a preset into data attributes and
 * CSS variables; globals.css holds the matching keyframes and hover/press
 * rules. To change how something moves, change it here.
 *
 * Presets animate separate CSS properties so they combine on one element:
 * press → `scale`, lift → `translate` + `box-shadow`, highlight → colours and
 * shadow, avatar-hop → a keyframe on a child avatar.
 */

/** Easing curves; the values live in globals.css (--g-*). */
export const EASE = {
  spring: "var(--g-spring)",
  springBounce: "var(--g-spring-bounce)",
  color: "var(--g-ease-color)",
  fade: "var(--g-ease-fade)",
} as const

interface EnterPreset {
  kind: "enter"
  duration: number
  ease: string
  /** Delay added per item index, for lists that appear together. */
  stagger?: number
}

interface InteractPreset {
  kind: "interact"
  duration: number
  ease: string
  /** CSS properties this preset transitions on the element itself. */
  properties: string[]
  /** Scale target, for presets that scale. */
  scale?: number
  /** Wait before starting, in ms (hover intent: skip quick fly-overs). */
  delay?: number
  /** Also respected when the reader prefers reduced motion (colour-only). */
  safeWhenReduced?: boolean
}

interface AmbientPreset {
  kind: "ambient"
  /** One full cycle, including the rest between beats. */
  duration: number
  ease: string
}

export type Preset = EnterPreset | InteractPreset | AmbientPreset

export const MOTION = {
  /** Appear: fade in and rise 4px. Messages, panels. */
  rise: { kind: "enter", duration: 240, ease: EASE.spring, stagger: 12 },
  /** Appear: plain crossfade. Whole views on navigation. */
  fade: { kind: "enter", duration: 240, ease: EASE.fade },
  /** Appear: fade in from 96% scale with a little overshoot. Chips, cards, prompts. */
  pop: { kind: "enter", duration: 280, ease: EASE.springBounce, stagger: 40 },
  /** Click: shrink to 97% while pressed, spring back on release. */
  press: { kind: "interact", duration: 180, ease: EASE.spring, properties: ["scale"], scale: 0.97 },
  /** Hover: rise 1px with a deeper shadow. Chips and cards. */
  lift: { kind: "interact", duration: 180, ease: EASE.spring, properties: ["translate", "box-shadow"] },
  /** Hover/selection: background, colour and shadow fade. Rows, buttons, fields. */
  highlight: {
    kind: "interact",
    duration: 140,
    ease: EASE.color,
    properties: ["background-color", "color", "box-shadow", "opacity"],
    safeWhenReduced: true,
  },
  /**
   * Hover on a row: after a short pause its avatar does a little cartoon hop
   * (squash, jump ~7px, stretch, land, settle). Size doesn't change.
   */
  "avatar-hop": { kind: "interact", duration: 560, ease: "ease-in-out", properties: [], delay: 120 },
  /** Appear: a whole setup screen, rising 16px out of a soft blur. */
  step: { kind: "enter", duration: 520, ease: EASE.spring },
  /**
   * Appear: an agent introducing itself. Its character springs up from
   * below, lands, then gives a little hop hello.
   */
  intro: { kind: "enter", duration: 1100, ease: "linear" },
  /** Ambient: gently floating up and down (an introduced agent, its halo). */
  float: { kind: "ambient", duration: 4200, ease: "ease-in-out" },
  /** Ambient: a status dot breathing (working agents). */
  pulse: { kind: "ambient", duration: 2400, ease: EASE.fade },
  /**
   * Ambient: a working agent's avatar does a small hop (4px, ~0.6s), then
   * rests; one beat every 3.6s. Give each agent its own `delay` so they
   * don't bounce in sync.
   */
  working: { kind: "ambient", duration: 3600, ease: "ease-in-out" },
} as const satisfies Record<string, Preset>

export type MotionPreset = keyof typeof MOTION

/** Staggered lists stop adding delay after this many items. */
export const MAX_STAGGER_ITEMS = 8
