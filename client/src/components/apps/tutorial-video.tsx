"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { PlayIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/** The walkthrough of setting up Privy (YouTube). */
export const PRIVY_VIDEO = "znWI4zCREOc"
/** The walkthrough of getting a Gemini API key from Google AI Studio (YouTube). */
export const GEMINI_VIDEO = "xqFrtaoQQNg"
/** The walkthrough of the group chat, for someone new to it (YouTube). */
export const TEAM_VIDEO = "T2Whc88TNTw"

/** How long the pointer rests on the box before it grows and plays. */
const HOVER_DELAY = 250

/** YouTube's privacy-enhanced player for a video, with these settings. */
const player = (id: string, settings: string) =>
  `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1&${settings}`

/**
 * A small video box: the video's thumbnail with a play button. Resting the
 * pointer on it grows it and plays it, muted; clicking (or `autoOpen`)
 * plays it large, with sound, over the page, the page still showing
 * behind. Nothing loads from YouTube until one of those.
 */
export function TutorialVideo({
  id,
  title,
  autoOpen = false,
  onAutoOpen,
  caption = "Watch how to set it up",
}: {
  id: string
  title: string
  /** The link under the box. */
  caption?: string
  /** Opens large as soon as it's shown. */
  autoOpen?: boolean
  /** Told when it opened on its own, so it needn't again. */
  onAutoOpen?: () => void
}) {
  const [large, setLarge] = React.useState(autoOpen)
  const [preview, setPreview] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const opened = React.useEffectEvent(() => onAutoOpen?.())

  React.useEffect(() => {
    if (autoOpen) opened()
    return () => clearTimeout(timer.current)
  }, [autoOpen])

  const enter = (event: React.PointerEvent) => {
    // Hover only: a tap goes straight to the large player.
    if (event.pointerType !== "mouse") return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setPreview(true), HOVER_DELAY)
  }
  const leave = () => {
    clearTimeout(timer.current)
    setPreview(false)
  }
  const open = () => {
    leave()
    setLarge(true)
  }

  return (
    <div className="flex w-44 shrink-0 flex-col gap-1">
      {/* Keeps the small box's place; the box grows over the page from its top right. */}
      <div className="relative aspect-video">
        <div
          onPointerEnter={enter}
          onPointerLeave={leave}
          className={cn(
            "absolute top-0 right-0 z-20 aspect-video w-full overflow-hidden rounded-md bg-black ring-1 ring-border/60 transition-[width,box-shadow] duration-300 ease-out",
            preview && "w-80 shadow-2xl ring-black/10",
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail, fixed size */}
          <img
            src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`}
            alt=""
            loading="lazy"
            className="absolute inset-0 size-full object-cover opacity-90"
          />
          {preview && (
            <iframe
              src={player(id, "mute=1&controls=0&disablekb=1")}
              title={title}
              tabIndex={-1}
              allow="autoplay; encrypted-media"
              className="pointer-events-none absolute inset-0 size-full"
            />
          )}
          <button
            type="button"
            onClick={open}
            aria-label={`Play: ${title}`}
            className="group absolute inset-0 flex items-center justify-center outline-hidden focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-full bg-black/65 text-white transition-[transform,opacity] group-hover:scale-110",
                preview && "size-11 opacity-90",
              )}
            >
              <PlayIcon className={cn("size-3.5 translate-x-px fill-current", preview && "size-5")} />
            </span>
          </button>
        </div>
      </div>
      <a href={`https://youtu.be/${id}`} target="_blank" rel="noreferrer" className="t-caption text-g-3 hover:text-g-1">
        {caption}
      </a>

      <DialogPrimitive.Root open={large} onOpenChange={setLarge}>
        <DialogPrimitive.Portal>
          {/* A see-through curtain: the page stays in sight behind. */}
          <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/55 duration-200 supports-backdrop-filter:backdrop-blur-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
          <DialogPrimitive.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(92vw,calc((100dvh-8rem)*16/9),1100px)] -translate-x-1/2 -translate-y-1/2 outline-none duration-200 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            <div className="relative aspect-video overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10">
              <iframe
                src={player(id, "")}
                title={title}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                className="absolute inset-0 size-full"
              />
            </div>
            <DialogPrimitive.Close
              aria-label="Close the video"
              className="absolute -top-12 right-0 flex size-9 items-center justify-center rounded-full bg-white/15 text-white outline-none backdrop-blur-sm transition-colors hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <XIcon className="size-5" />
            </DialogPrimitive.Close>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  )
}
