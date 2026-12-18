"use client"

import * as React from "react"
import { PlayIcon } from "lucide-react"

/** The walkthrough of setting up Privy (YouTube). */
export const PRIVY_VIDEO = "znWI4zCREOc"

/**
 * A small video box: the video's thumbnail with a play button, and its
 * player (YouTube's privacy-enhanced one) only once it's clicked, so the
 * page loads nothing from YouTube until then.
 */
export function TutorialVideo({ id, title }: { id: string; title: string }) {
  const [playing, setPlaying] = React.useState(false)
  return (
    <div className="flex w-44 shrink-0 flex-col gap-1">
      <div className="relative aspect-video overflow-hidden rounded-md bg-black ring-1 ring-border/60">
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
            {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail, fixed size */}
            <img
              src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`}
              alt=""
              loading="lazy"
              className="size-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
            />
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex size-8 items-center justify-center rounded-full bg-black/65 text-white transition-transform group-hover:scale-110">
                <PlayIcon className="size-3.5 translate-x-px fill-current" />
              </span>
            </span>
          </button>
        )}
      </div>
      <a
        href={`https://youtu.be/${id}`}
        target="_blank"
        rel="noreferrer"
        className="t-caption text-g-3 hover:text-g-1"
      >
        Watch how to set it up
      </a>
    </div>
  )
}
