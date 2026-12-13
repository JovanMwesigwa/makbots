"use client"

import * as React from "react"

import "./landing.css"

/**
 * The front page's glassy sky and its motion: a soft glow under the
 * cursor, a spotlight on the card under it, and sections rising in as they scroll into view
 * (`data-reveal`). Nothing moves for people who ask for less motion.
 */
export function LandingMotion() {
  const glow = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const shown = (el: Element) => el.setAttribute("data-shown", "")

    // Rising in: each section once, as it comes into view.
    const reveal = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          shown(entry.target)
          reveal.unobserve(entry.target)
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    )
    document.querySelectorAll("[data-reveal]").forEach((el) => (still ? shown(el) : reveal.observe(el)))
    if (still) return () => reveal.disconnect()

    const fine = window.matchMedia("(pointer: fine)").matches
    let x = window.innerWidth / 2
    let y = window.innerHeight / 3
    let gx = x
    let gy = y
    let frame = 0

    const tick = () => {
      // The glow follows the cursor with a little lag.
      gx += (x - gx) * 0.12
      gy += (y - gy) * 0.12
      glow.current?.style.setProperty("transform", `translate3d(${gx}px, ${gy}px, 0)`)
      frame = Math.abs(x - gx) + Math.abs(y - gy) > 0.5 ? requestAnimationFrame(tick) : 0
    }

    const onMove = (event: PointerEvent) => {
      x = event.clientX
      y = event.clientY
      if (fine && !frame) frame = requestAnimationFrame(tick)
      glow.current?.setAttribute("data-on", "")
      // The card under the cursor lights up where the cursor is.
      const card = (event.target as Element | null)?.closest?.(".lp-card") as HTMLElement | null
      if (card) {
        const box = card.getBoundingClientRect()
        card.style.setProperty("--mx", `${x - box.left}px`)
        card.style.setProperty("--my", `${y - box.top}px`)
      }
    }
    const onLeave = () => glow.current?.removeAttribute("data-on")

    if (fine) window.addEventListener("pointermove", onMove, { passive: true })
    document.documentElement.addEventListener("pointerleave", onLeave)
    return () => {
      reveal.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", onMove)
      document.documentElement.removeEventListener("pointerleave", onLeave)
    }
  }, [])

  return (
    <>
      <div className="lp-sky" aria-hidden="true" />
      <div ref={glow} className="lp-cursor" aria-hidden="true" />
    </>
  )
}
