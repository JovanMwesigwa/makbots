"use client"

/**
 * Ported from Kokonut UI's AI Send (MIT, https://kokonutui.com): no motion
 * (the app's presets and CSS), the app's tokens, several recipients, a way
 * to turn it down, and no demo: it's always driven by a real email.
 *
 * An email an agent wrote, as a draft to approve: who it goes to, the
 * subject, and the body, which the person can reword. Send counts down a
 * few seconds to undo, then calls `onSend` with the final text. `status`
 * follows what became of it.
 *
 *   <AISend
 *     draft={{ from: "me@example.com", to: ["ana@example.com"], subject: "Recap", body: "Hi Ana,…" }}
 *     status="draft"
 *     onSend={(draft) => approve(draft.body)}
 *     onDecline={() => deny()}
 *   />
 */

import * as React from "react"
import { CheckIcon, MailIcon, SendHorizontalIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export interface DraftEmail {
  /** The account it goes from, if known. */
  from?: string
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
}

/**
 * Where it is, from your app: a `draft` to approve, `sending` once approved,
 * `sent`, `failed` (`error` says why), or `declined` (turned down, or never
 * answered: `error` says which).
 */
export type SendStatus = "draft" | "sending" | "sent" | "failed" | "declined"

export interface AISendProps {
  draft: DraftEmail
  status: SendStatus
  /** The model is still writing the draft, so Send waits. */
  writing?: boolean
  /** Seconds to undo before it really sends. */
  undoSeconds?: number
  /**
   * Called once the undo window has passed, with the final text. Throw and
   * the draft comes back with the error's message.
   */
  onSend: (draft: DraftEmail) => Promise<void>
  /** "Don't send": shown only when you pass it. */
  onDecline?: () => void
  /** Why it failed or wasn't sent. */
  error?: string
  className?: string
}

/** The card's own steps, before `status` moves on. */
type Local = "idle" | "pending" | "submitting"

const reasonOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "It didn't send. Try again."

export function AISend({
  draft,
  status,
  writing = false,
  undoSeconds = 5,
  onSend,
  onDecline,
  error,
  className,
}: AISendProps) {
  const id = React.useId()
  const fade = useAnimation("fade")
  const [local, setLocal] = React.useState<Local>("idle")
  // Follows the draft as it streams in, until the person edits it.
  const [edited, setEdited] = React.useState<string>()
  const body = edited ?? draft.body
  const [left, setLeft] = React.useState(undoSeconds)
  const [failure, setFailure] = React.useState<string>()
  const sendRef = React.useRef<HTMLButtonElement>(null)
  const onSendRef = React.useRef(onSend)
  // The text as it stands, for when the countdown ends.
  const latest = React.useRef<DraftEmail>({ ...draft, body })
  React.useEffect(() => {
    onSendRef.current = onSend
    latest.current = { ...draft, body }
  })

  // Counts down the undo window, then sends for real.
  React.useEffect(() => {
    if (local !== "pending") return
    const t = setTimeout(() => {
      if (left > 1) {
        setLeft((n) => n - 1)
        return
      }
      setLeft(0)
      setLocal("submitting")
      onSendRef.current(latest.current).then(
        () => setLocal("idle"),
        (e: unknown) => {
          setFailure(reasonOf(e))
          setLocal("idle")
        },
      )
    }, 1000)
    return () => clearTimeout(t)
  }, [local, left])

  const send = () => {
    setLeft(undoSeconds)
    setFailure(undefined)
    setLocal("pending")
  }
  const undo = () => {
    setLocal("idle")
    requestAnimationFrame(() => sendRef.current?.focus())
  }

  const waiting = status === "draft"
  const busy = local !== "idle" || status === "sending"
  const folded = status === "sent" || status === "declined" || status === "failed"

  return (
    <div data-state={writing ? "writing" : folded ? status : busy ? "sending" : "draft"} className={cn("flex w-full max-w-md flex-col", className)}>
      <div className="overflow-hidden rounded-(--g-r-xl) bg-background shadow-xs ring-1 ring-border/70">
        {folded ? (
          <Outcome key={status} status={status} draft={{ ...draft, body }} error={error} />
        ) : (
          <div {...fade}>
            <dl className="divide-y divide-border/60 px-4 text-[13px]">
              <Field label="To">{draft.to.join(", ")}</Field>
              {!!draft.cc?.length && <Field label="Cc">{draft.cc.join(", ")}</Field>}
              {!!draft.bcc?.length && <Field label="Bcc">{draft.bcc.join(", ")}</Field>}
              <Field label="Subject">{draft.subject}</Field>
            </dl>
            <label className="sr-only" htmlFor={id}>
              Message
            </label>
            <textarea
              id={id}
              value={body}
              onChange={(e) => setEdited(e.target.value)}
              readOnly={!waiting || busy || writing}
              rows={6}
              className={cn(
                "block max-h-96 field-sizing-content w-full resize-none border-t border-border/60 bg-transparent px-4 pt-3 pb-4 t-read text-[14px] leading-6 text-g-1 caret-primary outline-hidden transition-opacity duration-200",
                busy && "opacity-50",
              )}
            />
            <div className="flex items-center gap-2 border-t border-border/60 px-3 py-2.5">
              {draft.from && (
                <span className="flex min-w-0 items-center gap-1.5 pl-1 text-[12px] text-g-3">
                  <MailIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{draft.from}</span>
                </span>
              )}
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {local === "pending" ? (
                  <button
                    type="button"
                    onClick={undo}
                    {...fade}
                    className="h-8 rounded-full px-3 text-[13px] font-medium text-g-1 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-foreground/10"
                  >
                    Undo
                  </button>
                ) : (
                  onDecline &&
                  waiting &&
                  !busy && (
                    <button
                      type="button"
                      onClick={onDecline}
                      className="h-8 rounded-full px-3 text-[13px] text-g-3 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      Don&apos;t send
                    </button>
                  )
                )}
                <SendButton
                  ref={sendRef}
                  local={local}
                  sending={status === "sending"}
                  disabled={writing || !waiting || !body.trim()}
                  left={left}
                  total={undoSeconds}
                  onSend={send}
                />
              </div>
            </div>
            {failure && local === "idle" && waiting && (
              <p role="alert" className="px-4 pb-3 text-[12.5px] text-destructive">
                {failure}
              </p>
            )}
          </div>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {local === "pending" ? `Sending in ${left} seconds` : ""}
        {status === "sent" ? "Sent" : ""}
      </p>
    </div>
  )
}

/** What became of it, folded to a line: sent, not sent, or failed. */
function Outcome({ status, draft, error }: { status: SendStatus; draft: DraftEmail; error?: string }) {
  const fade = useAnimation("fade")
  const pop = useAnimation("pop", { delay: 80 })
  const sent = status === "sent"
  const title = sent ? `Sent to ${draft.to.join(", ")}` : status === "failed" ? "Didn't send" : "Not sent"
  return (
    <div {...fade} className="flex items-center gap-3 px-4 py-3">
      <span
        {...(sent ? pop : {})}
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full",
          sent ? "bg-primary text-primary-foreground" : "bg-foreground/[0.06] text-g-3",
        )}
      >
        {sent ? (
          <CheckIcon aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
        ) : (
          <MailIcon aria-hidden="true" className="size-3.5" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[13.5px] font-medium", status === "failed" ? "text-destructive" : "text-g-1")}>{title}</p>
        <p className="mt-0.5 truncate text-[12px] text-g-3">{!sent && error ? error : draft.subject}</p>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-3">
      <dt className="w-14 shrink-0 text-g-3">{label}</dt>
      <dd className="min-w-0 truncate text-g-1">{children}</dd>
    </div>
  )
}

/** Send, then a ring that drains while the undo window is open, then sending. */
function SendButton({
  ref,
  local,
  sending,
  disabled,
  left,
  total,
  onSend,
}: {
  ref: React.Ref<HTMLButtonElement>
  local: Local
  sending: boolean
  disabled: boolean
  left: number
  total: number
  onSend: () => void
}) {
  const fade = useAnimation("fade")
  const press = useAnimation("press")
  const pending = local === "pending"
  const busy = pending || local === "submitting" || sending
  return (
    <button
      ref={ref}
      type="button"
      onClick={onSend}
      disabled={busy || disabled}
      {...(busy ? {} : press)}
      className={cn(
        "group/send flex h-8 min-w-[84px] items-center justify-center gap-2 rounded-full px-3.5 text-[13px] font-medium outline-hidden transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        disabled && !busy && "opacity-50",
        busy
          ? "bg-foreground/[0.06] text-g-2"
          : "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(0_0_0/0.16)] hover:bg-primary/90",
      )}
    >
      {busy ? (
        <span key="pending" {...fade} className="flex items-center gap-2">
          {pending ? (
            <span className="relative flex size-5 items-center justify-center">
              <svg aria-hidden="true" viewBox="0 0 20 20" className="absolute inset-0 -rotate-90">
                <circle cx="10" cy="10" r="8" fill="none" strokeWidth="1.75" className="stroke-g-4/40" />
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  fill="none"
                  pathLength={1}
                  strokeLinecap="round"
                  strokeWidth="1.75"
                  className="ai-drain stroke-primary"
                  style={{ "--ai-drain": `${total}s` } as React.CSSProperties}
                />
              </svg>
              <span key={left} {...fade} className="relative font-mono text-[10.5px] tabular-nums">
                {left > 0 ? left : ""}
              </span>
            </span>
          ) : (
            <RingSpinner />
          )}
          Sending
        </span>
      ) : (
        <span key="send" {...fade} className="flex items-center gap-1.5">
          Send
          {/* Leans forward on hover, as if about to go. */}
          <SendHorizontalIcon
            aria-hidden="true"
            className="size-3.5 transition-transform duration-200 ease-(--g-spring) group-hover/send:translate-x-0.5 motion-reduce:transition-none"
          />
        </span>
      )}
    </button>
  )
}
