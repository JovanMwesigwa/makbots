"use client"

import * as React from "react"
import { PlayIcon } from "lucide-react"

/** The walkthrough of the app (YouTube). */
export const WALKTHROUGH_VIDEO = "h2XFgE0EMN4"

/**
 * The app's walkthrough, as a large glass framed player: its thumbnail
 * with a play button, and YouTube's privacy-enhanced player only once it's
 * clicked, so the page loads nothing from YouTube until then.
 */
export function WalkthroughVideo({ id = WALKTHROUGH_VIDEO, title = "Makbots walkthrough" }: { id?: string; title?: string }) {
  const [playing, setPlaying] = React.useState(false)
  return (
    <div className="w-full max-w-[960px] rounded-(--g-r-xl) bg-(--g-glass-card) p-2 shadow-(--g-sh-shell) backdrop-blur-[28px] sm:p-3">
      <div className="relative aspect-video overflow-hidden rounded-(--g-r-lg) bg-black">
        {playing ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1`}
            title={title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            className="absolute inset-0 size-full"
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            aria-label={`Play: ${title}`}
            className="group absolute inset-0 outline-hidden focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail */}
            <img
              src={`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`}
              alt=""
              loading="lazy"
              className="size-full object-cover opacity-90 transition-opacity duration-300 group-hover:opacity-100"
            />
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex size-16 items-center justify-center rounded-full bg-white/90 text-g-1 shadow-(--g-sh-shell) backdrop-blur-md transition-transform duration-300 group-hover:scale-110 sm:size-20">
                <PlayIcon className="size-6 translate-x-0.5 fill-current sm:size-7" />
              </span>
            </span>
          </button>
        )}
      </div>
    </div>
  )
}
