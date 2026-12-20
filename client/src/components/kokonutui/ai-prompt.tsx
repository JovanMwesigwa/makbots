"use client"

/**
 * AI prompt input, from Kokonut UI (https://kokonutui.com, MIT, v2.0.0),
 * ported to this project: base-ui menus, motion through useAnimation (no
 * `motion` package), the app's primary colour, and no demo data.
 *
 *   <AIPrompt
 *     models={[{ name: "Claude Sonnet 5.5" }]}
 *     placeholder="Message Mak"
 *     responding={busy}
 *     onSubmit={(text) => send(text)}   // resolve false to put the text back
 *     onStop={stop}
 *   />
 *
 * Optional: several `models` (a menu, with `efforts` per model), `commands`
 * (a menu on "/"), `onAttach` (files: button, drop and paste), `headerText`.
 */

import * as React from "react"
import { ArrowUp, Check, ChevronDown, FileText, Plus, Slash, Sparkles, X } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { useAnimation } from "@/hooks/use-animation"
import { WaveText } from "@/components/kokonutui/ai-loading"
import { useAutoResizeTextarea } from "@/hooks/use-auto-resize-textarea"
import { mentionPattern } from "@/lib/mentions"
import { cn } from "@/lib/utils"

export interface PromptCommand {
  id: string
  label: string
  /** Shown in the menu in place of the label, which is still what's typed: a platform's own name ("Polymarket" for "polymarket"). */
  title?: string
  description?: string
  icon?: React.ReactNode
  /** A mention's handle, shown by its name ("@mak"); typing it finds them too. */
  handle?: string
  /** A command's arguments, e.g. "[network] [token]": shown in the menu, and greyed after it as it's typed. */
  hint?: string
  /** A command as it might be sent, shown under the menu for the highlighted one. */
  example?: string
  /** What its first argument can be: a second menu once the command is written. An option's own options come next ("/opportunities perps " → markets). */
  options?: PromptCommand[]
  /** Its options can be picked again and again ("BTC ETH"), not just once. */
  many?: boolean
  /** Done here instead of being sent (e.g. opening a panel). */
  run?: () => void
  /** The menu's section it's listed under ("Wallet", "Trading"…), in the order sections first appear. */
  group?: string
  /** Other words that find it as an option ("anthropic" for xyz:ANT). */
  keywords?: string[]
}

export interface PromptAttachment {
  id: string
  file: File
}

export interface PromptModel {
  name: string
  /** One line under the name in the menu. */
  description?: string
  /** Effort levels, lowest first, e.g. ["Low", "Medium", "High"]. None: no Effort button. */
  efforts?: string[]
  /** Effort to start on when the model is picked fresh. */
  defaultEffort?: string
}

export interface AIPromptProps {
  /** One model shows as a label; more open a menu. */
  models: PromptModel[]
  /** Name of the model selected at first. */
  defaultModel?: string
  onModelChange?: (model: PromptModel) => void
  /** The "/command" the message starts with as it's typed ("book"), or null: e.g. to load its options. */
  onCommandChange?: (command: string | null) => void
  placeholder?: string
  /** Accessible name of the text box. */
  label?: string
  /** One line above the box. Leave out to hide the header. */
  headerText?: string
  /** Label of the header button, which switches to `promotedModel`. */
  headerAction?: string
  promotedModel?: string
  /**
   * Sends the message. Without `responding`, a returned promise shows Stop
   * until it settles (`signal` aborts on Stop). Resolving `false` means it
   * wasn't sent: the text comes back to edit.
   */
  onSubmit?: (
    value: string,
    model: string,
    options: { effort: string | null; files: File[]; signal: AbortSignal; command: PromptCommand | null },
  ) => unknown
  /** A reply is being written (controlled). Leave out to follow onSubmit's promise. */
  responding?: boolean
  /** Stop can't be pressed now (it was, or the run can't be stopped). */
  stopping?: boolean
  /** Stop was pressed and the run isn't over yet: shown as "Stopping". */
  stopRequested?: boolean
  onStop?: () => void
  /**
   * Shown when the message starts with "/". Picking one writes "/label " in
   * the message (highlighted, its `hint` greyed after it), or runs it if it
   * has `run`. Empty: no menu.
   */
  commands?: PromptCommand[]
  /**
   * Who "@" can name (e.g. the agents in a group chat): typing "@" opens a
   * menu of them, and picking one writes "@Name " in the message.
   */
  mentions?: PromptCommand[]
  /** Files picked, dropped or pasted. Leave out to turn attachments off. */
  onAttach?: (files: File[]) => void
  /**
   * Controls at the bottom left, in place of the model menu (e.g. a model
   * selector that saves the agent's model, and other settings).
   */
  toolbar?: React.ReactNode
  disabled?: boolean
  maxLength?: number
  className?: string
}

/** Hints for the usual effort names; other names show without one. */
const EFFORT_HINTS: Record<string, string> = {
  Minimal: "Skips reasoning almost entirely",
  Low: "Answers right away",
  Medium: "Thinks briefly first",
  High: "Thinks longer on hard problems",
  Max: "No limit on thinking",
}

const effortsOf = (model: PromptModel | undefined) => model?.efforts ?? []

function startEffort(model: PromptModel | undefined) {
  const efforts = effortsOf(model)
  if (efforts.length === 0) return null
  return model?.defaultEffort && efforts.includes(model.defaultEffort) ? model.defaultEffort : (efforts.at(-1) ?? null)
}

/** The effort to keep when switching models: the same level, or the one at the same height. */
function carryEffort(from: PromptModel | undefined, to: PromptModel, effort: string | null) {
  const next = effortsOf(to)
  if (next.length === 0) return null
  if (effort && next.includes(effort)) return effort
  const previous = effortsOf(from)
  if (!effort || previous.length < 2) return startEffort(to)
  const share = previous.indexOf(effort) / (previous.length - 1)
  return next[Math.round(share * (next.length - 1))] ?? startEffort(to)
}

// Decorative: the model's name carries the label.
const CLAUDE_ICON = (
  <svg aria-hidden="true" fill="#D57156" height="1em" style={{ flex: "none", lineHeight: "1" }} viewBox="0 0 256 257" width="1em" xmlns="http://www.w3.org/2000/svg">
    <path d="m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z" />
  </svg>
)

const modelIcon = (model: string) =>
  /claude/i.test(model) ? CLAUDE_ICON : <Sparkles aria-hidden="true" className="size-3.5 text-primary" />

const WHITESPACE = /\s/

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function AttachmentChip({ attachment, onRemove }: { attachment: PromptAttachment; onRemove: () => void }) {
  const rise = useAnimation("rise")
  const { file } = attachment
  const isImage = file.type.startsWith("image/")
  const imageRef = React.useRef<HTMLImageElement>(null)

  // Revoked on unmount, so a removed chip doesn't keep its image in memory.
  React.useEffect(() => {
    if (!isImage || !imageRef.current) return
    const url = URL.createObjectURL(file)
    imageRef.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file, isImage])

  return (
    <li className="flex h-11 max-w-52 items-center gap-2 rounded-xl bg-foreground/[0.03] py-1 pr-1.5 pl-1 ring-1 ring-foreground/5" {...rise}>
      <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-foreground/5 text-g-3">
        {isImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- object URL preview, nothing to optimise
          <img alt="" className="size-full object-cover" height={36} ref={imageRef} width={36} />
        ) : (
          <FileText aria-hidden="true" className="size-4" />
        )}
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-xs text-g-1">{file.name}</span>
        <span className="block text-[10px] text-g-3 tabular-nums">{formatSize(file.size)}</span>
      </span>
      <button
        aria-label={`Remove ${file.name}`}
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-g-3 transition-colors duration-150 hover:bg-foreground/5 hover:text-g-1 focus-visible:ring-1 focus-visible:ring-primary focus-visible:outline-hidden"
        onClick={onRemove}
        type="button"
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  )
}

/** Bolds the part of the label typed after "/". */
function MatchedLabel({ label, query }: { label: string; query: string }) {
  const start = query ? label.toLowerCase().indexOf(query) : -1
  if (start < 0) return <>{label}</>
  const end = start + query.length
  return (
    <>
      {label.slice(0, start)}
      <span className="font-medium text-g-1">{label.slice(start, end)}</span>
      {label.slice(end)}
    </>
  )
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-foreground/5 px-1 font-sans text-[10px] text-g-2">
      {children}
    </kbd>
  )
}

function CommandMenu({
  id,
  label = "Commands",
  prefix = "/",
  commands,
  query,
  activeIndex,
  onHover,
  onSelect,
}: {
  id: string
  label?: string
  /** Written before each label: "/" for commands, nothing for a command's options. */
  prefix?: string
  commands: PromptCommand[]
  query: string | null
  activeIndex: number
  onHover: (index: number) => void
  onSelect: (command: PromptCommand) => void
}) {
  // Opened by typing, so it only fades.
  const fade = useAnimation("fade")
  const listRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  }, [activeIndex])
  const active = commands[activeIndex]
  return (
    <div className="absolute inset-x-0 bottom-full z-10 mb-2 rounded-xl bg-popover p-1 shadow-lg ring-1 ring-foreground/10" {...fade}>
      <div aria-label={label} className="max-h-72 overflow-x-hidden overflow-y-auto overscroll-contain" id={id} ref={listRef} role="listbox">
        {commands.map((command, i) => (
          <React.Fragment key={command.id}>
          {command.group && command.group !== commands[i - 1]?.group && (
            <div
              className={cn("flex h-7 items-end px-2 pb-1 text-[11px] font-medium text-g-4", i > 0 && "mt-1 border-t border-foreground/5")}
              role="presentation"
            >
              {command.group}
            </div>
          )}
          <div
            aria-selected={i === activeIndex}
            className={cn("flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2", i === activeIndex && "bg-foreground/5")}
            id={`${id}-${command.id}`}
            onClick={() => onSelect(command)}
            onMouseDown={(e) => e.preventDefault()}
            onPointerMove={() => onHover(i)}
            role="option"
            tabIndex={-1}
          >
            <span className="flex size-6 shrink-0 items-center justify-center text-g-3 [&_svg]:size-4">{command.icon ?? <Slash />}</span>
            <span className="shrink-0 text-sm text-g-1">
              {prefix && <span className="text-primary">{prefix}</span>}
              <MatchedLabel label={command.title ?? command.label} query={query ?? ""} />
            </span>
            {/* Long hints and descriptions shorten (…) rather than widen the menu. */}
            {command.hint && (
              <span className="hidden min-w-0 shrink-[2] truncate text-xs text-g-4 sm:inline" title={command.hint}>
                {command.hint}
              </span>
            )}
            {command.description && (
              <span className="ml-auto min-w-0 shrink truncate pl-2 text-xs text-g-3" title={command.description}>
                {command.description}
              </span>
            )}
          </div>
          </React.Fragment>
        ))}
      </div>
      {/* What the highlighted one looks like sent, or that it stays here. */}
      {active && (active.example || active.run) && (
        <div className="mt-1 flex min-w-0 items-center gap-1.5 border-t border-foreground/5 px-2 pt-1.5 text-xs text-g-3">
          {active.example ? (
            <>
              <span className="shrink-0">For example</span>
              <span className="truncate rounded-md bg-foreground/5 px-1.5 py-0.5 text-g-1">{active.example}</span>
            </>
          ) : (
            <span className="truncate">Opens here, without messaging the agent</span>
          )}
        </div>
      )}
      <div className="mt-1 flex items-center gap-3 border-t border-foreground/5 px-2 pt-1.5 pb-1 text-[11px] text-g-3">
        <span className="flex items-center gap-1">
          <Key>↑</Key>
          <Key>↓</Key>
          to move
        </span>
        <span className="flex items-center gap-1">
          <Key>↵</Key>
          to pick
        </span>
        <span className="flex items-center gap-1">
          <Key>esc</Key>
          to close
        </span>
      </div>
    </div>
  )
}

/**
 * Who can be named, over the prompt as "@" is typed (as in a messaging
 * app): each one's picture, name and handle, and what they do. The typed
 * part is bold; ↑↓ move, Enter or a click picks.
 */
function MentionMenu({
  id,
  people,
  query,
  activeIndex,
  onHover,
  onSelect,
}: {
  id: string
  people: PromptCommand[]
  query: string
  activeIndex: number
  onHover: (index: number) => void
  onSelect: (person: PromptCommand) => void
}) {
  const fade = useAnimation("fade")
  const listRef = React.useRef<HTMLDivElement>(null)
  // The highlighted one stays in view as the arrows move through a long list.
  React.useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  }, [activeIndex])
  return (
    <div className="absolute inset-x-0 bottom-full z-10 mb-2 rounded-xl bg-popover p-1 shadow-lg ring-1 ring-foreground/10" {...fade}>
      <div aria-label="Members" className="max-h-64 overflow-x-hidden overflow-y-auto overscroll-contain" id={id} ref={listRef} role="listbox">
        {people.map((person, i) => (
          <div
            aria-selected={i === activeIndex}
            className={cn("flex h-12 cursor-pointer items-center gap-2.5 rounded-lg px-2", i === activeIndex && "bg-foreground/5")}
            id={`${id}-${person.id}`}
            key={person.id}
            onClick={() => onSelect(person)}
            onMouseDown={(e) => e.preventDefault()}
            onPointerMove={() => onHover(i)}
            role="option"
            tabIndex={-1}
          >
            <span className="flex size-8 shrink-0 items-center justify-center">{person.icon}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="shrink-0 text-sm text-g-1">
                  <MatchedLabel label={person.label} query={query} />
                </span>
                {person.handle && (
                  <span className="truncate text-xs text-g-3">
                    <MatchedLabel label={person.handle} query={query ? `@${query}` : ""} />
                  </span>
                )}
              </span>
              {person.description && <span className="truncate text-xs text-g-3">{person.description}</span>}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-1 flex items-center gap-3 border-t border-foreground/5 px-2 pt-1.5 pb-1 text-[11px] text-g-3">
        <span className="flex items-center gap-1">
          <Key>↑</Key>
          <Key>↓</Key>
          to move
        </span>
        <span className="flex items-center gap-1">
          <Key>↵</Key>
          to pick
        </span>
        <span className="flex items-center gap-1">
          <Key>esc</Key>
          to close
        </span>
      </div>
    </div>
  )
}

/**
 * What's typed, drawn behind the (see-through) text box: the "/command" it
 * starts with and each mention in the primary colour, and the command's
 * arguments still to type greyed after the text. Same type, padding and
 * wrapping as the box, and scrolled with it, so the caret sits on the
 * letters (so colour only: nothing that changes a letter's width).
 */
const PromptHighlights = React.forwardRef<
  HTMLDivElement,
  { value: string; pattern: RegExp | null; commandLength: number; ghost: string; className: string }
>(function PromptHighlights({ value, pattern, commandLength, ghost, className }, ref) {
  const rest = value.slice(commandLength)
  const pieces = pattern ? rest.split(pattern) : [rest]
  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} data-prompt-highlights ref={ref}>
      {commandLength > 0 && <span className="rounded-[4px] bg-primary/10 text-primary">{value.slice(0, commandLength)}</span>}
      {pieces.map((piece, i) =>
        i % 2 === 1 ? (
          <span className="text-primary" key={i}>
            {piece}
          </span>
        ) : (
          piece
        ),
      )}
      {ghost && <span className="text-g-4">{ghost}</span>}
      {/* Keeps a last empty line its height. */}
      {"\u200b"}
    </div>
  )
})

/** Beside the button once Stop is pressed: it took, the run is ending. */
function StoppingNote() {
  const fade = useAnimation("fade")
  return (
    <span {...fade} role="status" className="mr-1.5 flex h-7 items-center t-label text-g-3">
      <WaveText text="Stopping" />
    </span>
  )
}

function SendButton({
  responding,
  stopping,
  stopRequested = false,
  canSend,
  onSend,
  onStop,
}: {
  responding: boolean
  stopping: boolean
  stopRequested?: boolean
  canSend: boolean
  onSend: () => void
  onStop: () => void
}) {
  const ending = responding && stopRequested
  const press = useAnimation("press")
  // One button, two faces that crossfade: Send turning into Stop reads as one control.
  const face = "absolute inset-0 flex items-center justify-center transition-[opacity,filter] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]"
  return (
    <button
      aria-label={ending ? "Stopping" : responding ? "Stop response" : "Send message"}
      aria-busy={ending || undefined}
      className={cn(
        "relative size-8 shrink-0 rounded-full",
        "focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:outline-hidden",
        // Fills in once there is something to send. Stop keeps the fill; once pressed, it quietens.
        ending
          ? "bg-primary/15 text-primary"
          : responding || canSend
            ? "bg-primary text-primary-foreground hover:bg-primary/85"
            : "bg-foreground/5 text-g-4",
      )}
      disabled={responding ? stopping : !canSend}
      onClick={responding ? onStop : onSend}
      type="button"
      {...press}
      style={{ ...press.style, transition: [press.style?.transition, "background-color 150ms, color 150ms"].filter(Boolean).join(", ") }}
    >
      <span aria-hidden="true" className={cn(face, responding ? "opacity-0 blur-[2px]" : "blur-0 opacity-100")}>
        <ArrowUp className="size-4" strokeWidth={2.25} />
      </span>
      <span aria-hidden="true" className={cn(face, responding ? "blur-0 opacity-100" : "opacity-0 blur-[2px]")}>
        <span
          className={cn(
            "size-2.5 rounded-[2px] bg-current transition-transform duration-200",
            ending && "scale-75 motion-safe:animate-pulse",
          )}
        />
      </span>
      {/* Pressed: a ring runs round the button until the run is over. */}
      {ending && (
        <svg aria-hidden="true" viewBox="0 0 32 32" className="absolute inset-0 size-8 motion-safe:animate-spin">
          <circle cx="16" cy="16" r="14.5" fill="none" strokeWidth="2" className="stroke-primary/20" />
          <circle
            cx="16"
            cy="16"
            r="14.5"
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="22 70"
            className="stroke-primary"
          />
        </svg>
      )}
    </button>
  )
}

function PromoHeader({
  model,
  text,
  action,
  canSwitch,
  inUse,
  onAction,
}: {
  model: string
  text: string
  action: string
  canSwitch: boolean
  inUse: boolean
  onAction: () => void
}) {
  return (
    <div className="flex h-9 items-center gap-2 pr-1.5 pl-3 text-xs">
      <span className="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5">{modelIcon(model)}</span>
      <p className="min-w-0 flex-1 truncate text-g-2">{text}</p>
      {action && canSwitch && (
        <button
          className={cn(
            "flex h-6 shrink-0 items-center gap-1 rounded-full px-2 font-medium transition-colors duration-150",
            "focus-visible:ring-1 focus-visible:ring-primary focus-visible:outline-hidden",
            inUse ? "text-g-3" : "text-g-1 hover:bg-foreground/5",
          )}
          disabled={inUse}
          onClick={onAction}
          type="button"
        >
          {inUse ? (
            <>
              <Check aria-hidden="true" className="size-3" />
              In use
            </>
          ) : (
            action
          )}
        </button>
      )}
    </div>
  )
}

/** Rising bars, filled up to the current effort, like a signal meter. */
function EffortBars({ count, level }: { count: number; level: number }) {
  return (
    <span aria-hidden="true" className="flex h-3 items-end gap-[2px]">
      {Array.from({ length: count }, (_, i) => (
        <span
          className={cn("w-[3px] rounded-[1px] transition-colors duration-200", i <= level ? "bg-primary" : "bg-foreground/15")}
          key={i}
          style={{
            height: `${((i + 1) / count) * 100}%`,
            // Bars fill bottom up and empty top down.
            transitionDelay: `${(i <= level ? i : count - 1 - i) * 30}ms`,
          }}
        />
      ))}
    </span>
  )
}

const ghostButton = cn(
  "flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-g-2",
  "hover:bg-foreground/5 hover:text-g-1 data-popup-open:bg-foreground/5 data-popup-open:text-g-1",
  "transition-colors duration-150",
  "focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:outline-hidden",
)

const menuPanel = "rounded-xl p-1 shadow-lg"

function ModelMenu({ models, selected, onSelect }: { models: PromptModel[]; selected: string; onSelect: (model: PromptModel) => void }) {
  const name = (
    <>
      <span className="flex items-center [&_svg]:size-3.5">{modelIcon(selected)}</span>
      <span className="font-medium whitespace-nowrap">{selected}</span>
    </>
  )
  // One model: nothing to pick, so a label.
  if (models.length <= 1) return <span className="flex h-8 items-center gap-1.5 px-2.5 text-xs text-g-2">{name}</span>

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button className={cn(ghostButton, "group pr-2")} type="button" />}>
        {name}
        <ChevronDown aria-hidden="true" className="size-3 opacity-50 transition-transform duration-200 group-data-popup-open:rotate-180" />
      </DropdownMenuTrigger>
      {/* Opens upward: the prompt sits at the bottom of a chat. */}
      <DropdownMenuContent align="start" className={cn(menuPanel, "w-72")} side="top" sideOffset={8}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[11px] font-normal">Model</DropdownMenuLabel>
          {models.map((model) => (
            <DropdownMenuItem className="flex items-center gap-2.5 rounded-lg px-2 py-1.5" key={model.name} onClick={() => onSelect(model)}>
              <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5">{modelIcon(model.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs">{model.name}</span>
                {model.description && <span className="block truncate text-[11px] text-muted-foreground">{model.description}</span>}
              </span>
              <Check aria-hidden="true" className={cn("size-3.5 shrink-0", model.name !== selected && "invisible")} />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** How hard the model thinks: its own control, to turn up for one hard question. */
function EffortMenu({ efforts, value, onChange }: { efforts: string[]; value: string; onChange: (effort: string) => void }) {
  const level = Math.max(0, efforts.indexOf(value))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button aria-label={`Effort: ${value}. Change`} className={ghostButton} type="button" />}>
        <EffortBars count={efforts.length} level={level} />
        <span className="tabular-nums">{value}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={cn(menuPanel, "w-60")} side="top" sideOffset={8}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[11px] font-normal">Effort</DropdownMenuLabel>
          {/* Highest first, so the list reads like the bars: up is more. */}
          <DropdownMenuRadioGroup onValueChange={(next) => onChange(String(next))} value={value}>
            {[...efforts].reverse().map((effort) => (
              <DropdownMenuRadioItem className="flex items-center gap-2.5 rounded-lg py-1.5 pr-2 pl-2 [&>span:first-child]:hidden" key={effort} value={effort}>
                <EffortBars count={efforts.length} level={efforts.indexOf(effort)} />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs">{effort}</span>
                  {EFFORT_HINTS[effort] && <span className="block truncate text-[11px] text-muted-foreground">{EFFORT_HINTS[effort]}</span>}
                </span>
                <Check aria-hidden="true" className={cn("size-3.5 shrink-0", effort !== value && "invisible")} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The prompt's text: shared by the box and the highlights behind it, so they line up exactly. */
const TEXT_BOX =
  "px-4 pt-3.5 pb-1 text-[15px] leading-relaxed whitespace-pre-wrap wrap-break-word md:text-[15px] [@media(pointer:coarse)]:text-base"

/**
 * Who matches what's typed after "@": by name or handle, those it starts
 * (or a word of theirs starts) first, then any containing it.
 */
function matchMentions(mentions: PromptCommand[], query: string): PromptCommand[] {
  if (!query) return mentions
  const rank = (m: PromptCommand) => {
    const texts = [m.label, m.handle?.replace(/^@/, "") ?? ""].map((t) => t.toLowerCase())
    if (texts.some((t) => t.startsWith(query))) return 0
    if (texts.some((t) => t.split(/[\s._-]+/).some((w) => w.startsWith(query)))) return 1
    if (texts.some((t) => t.includes(query))) return 2
    return -1
  }
  return mentions
    .map((m) => ({ m, r: rank(m) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r)
    .map(({ m }) => m)
}

/**
 * Commands whose label starts with what's typed after "/", then any
 * containing it; kept in their sections, in the order those come.
 */
function matchCommands(commands: PromptCommand[], query: string): PromptCommand[] {
  const starting = commands.filter((c) => c.label.toLowerCase().startsWith(query))
  const found = [...starting, ...commands.filter((c) => !starting.includes(c) && c.label.toLowerCase().includes(query))]
  const sections = [...new Set(commands.map((c) => c.group ?? ""))]
  return found.sort((a, b) => sections.indexOf(a.group ?? "") - sections.indexOf(b.group ?? ""))
}

/**
 * A command's options matching what's typed: by name (or its part after
 * "xyz:"), description or keywords, those starting with it first, then
 * any containing it; kept in their sections.
 */
function matchOptions(options: PromptCommand[], query: string): PromptCommand[] {
  const words = (o: PromptCommand) =>
    [o.label, o.label.replace(/^[^:]*:/, ""), o.description ?? "", ...(o.keywords ?? [])].map((w) => w.toLowerCase())
  const starting = options.filter((o) => words(o).some((w) => w.startsWith(query)))
  const found = [...starting, ...options.filter((o) => !starting.includes(o) && words(o).some((w) => w.includes(query)))]
  const sections = [...new Set(options.map((o) => o.group ?? ""))]
  return found.sort((a, b) => sections.indexOf(a.group ?? "") - sections.indexOf(b.group ?? ""))
}

/**
 * The options for the word being typed after a command (caret at the end,
 * one line): the command's own, then, past each word that picked an
 * option, that option's (an option of a `many` list keeps the same list).
 * `prefix` is everything before that word.
 */
function optionLevel(
  command: PromptCommand,
  value: string,
): { options: PromptCommand[]; query: string; prefix: string; picked: number } | null {
  if (!command.options || value.includes("\n")) return null
  const rest = value.slice(command.label.length + 1)
  if (!rest.startsWith(" ")) return null
  const words = rest.slice(1).split(" ")
  const query = words.pop() ?? ""
  let level: PromptCommand = command
  // What's been picked from this level's list so far (a `many` list): not offered again.
  let picked = new Set<string>()
  for (const word of words) {
    if (!word) continue
    const found = level.options?.find((o) => o.label.toLowerCase() === word.toLowerCase())
    if (!found) return null
    if (found.options) {
      level = found
      picked = new Set()
    } else if (level.many) picked.add(found.label)
    else return null
  }
  if (!level.options) return null
  // After a pick, the list waits for the next one to be typed: Enter sends, it doesn't add another.
  if (picked.size > 0 && !query) return null
  return {
    options: level.options.filter((o) => !picked.has(o.label)),
    query: query.toLowerCase(),
    prefix: value.slice(0, value.length - query.length),
    picked: picked.size,
  }
}

/** The command a message starts with, written out in full: "/deposit" or "/deposit base". */
function commandOf(commands: PromptCommand[], text: string): PromptCommand | null {
  const typed = /^\/(\S+)(?=\s|$)/.exec(text)?.[1].toLowerCase()
  return (typed && commands.find((c) => c.label.toLowerCase() === typed)) || null
}

/**
 * The arguments still to type, greyed after the text: all of the hint
 * after "/deposit", what's left of it after "/deposit base ". Nothing once
 * the line goes on, or past the first line.
 */
function ghostOf(command: PromptCommand, value: string): string {
  if (!command.hint || value.includes("\n")) return ""
  const typed = value.slice(command.label.length + 1)
  if (typed === "") return ` ${command.hint}`
  if (!typed.endsWith(" ")) return ""
  const words = typed.trim().split(/\s+/).filter(Boolean).length
  return command.hint.split(" ").slice(words).join(" ")
}

export function AIPrompt({
  models,
  defaultModel,
  onModelChange,
  onCommandChange,
  placeholder = "Ask anything",
  label = "Message",
  headerText,
  headerAction = "Try it",
  promotedModel,
  onSubmit,
  responding: respondingProp,
  stopping = false,
  stopRequested = false,
  onStop,
  onAttach,
  toolbar,
  commands = [],
  mentions = [],
  disabled = false,
  maxLength,
  className,
}: AIPromptProps) {
  const [value, setValue] = React.useState("")
  const [menuIndex, setMenuIndex] = React.useState(0)
  const [menuDismissed, setMenuDismissed] = React.useState(false)
  // Where the caret is: an "@" just before it opens the mention menu.
  const [caret, setCaret] = React.useState(0)
  const menuId = React.useId()
  const highlightsRef = React.useRef<HTMLDivElement>(null)
  const pattern = React.useMemo(() => mentionPattern(mentions.map((m) => m.label)), [mentions])
  const textareaId = React.useId()
  const [attachments, setAttachments] = React.useState<PromptAttachment[]>([])
  const [pending, setPending] = React.useState(false)
  const responding = respondingProp ?? pending
  const [isDragging, setIsDragging] = React.useState(false)
  const abortRef = React.useRef<AbortController | null>(null)
  const nextIdRef = React.useRef(0)
  // The last message sent, for ↑ in an empty prompt (as in a terminal).
  const lastSentRef = React.useRef("")
  const { textareaRef, adjustHeight } = useAutoResizeTextarea({ minHeight: 56, maxHeight: 280 })
  const [selectedModel, setSelectedModel] = React.useState(() =>
    defaultModel && models.some((m) => m.name === defaultModel) ? defaultModel : (models[0]?.name ?? ""),
  )
  // The models can change under the prompt (e.g. the agent's model was changed).
  const currentModel = models.find((m) => m.name === selectedModel) ?? models[0]
  const modelName = currentModel?.name ?? ""
  const [effort, setEffort] = React.useState(() => startEffort(currentModel))

  React.useEffect(() => () => abortRef.current?.abort(), [])

  const pickModel = (next: PromptModel) => {
    setEffort(carryEffort(currentModel, next, effort))
    setSelectedModel(next.name)
    onModelChange?.(next)
  }

  const addFiles = (files: FileList | File[]) => {
    const list = Array.from(files)
    if (!onAttach || list.length === 0) return
    onAttach(list)
    setAttachments((current) => [
      ...current,
      ...list.map((file) => {
        nextIdRef.current += 1
        return { id: `attachment-${nextIdRef.current}`, file }
      }),
    ])
  }

  const removeAttachment = (id: string) => {
    setAttachments((current) => current.filter((a) => a.id !== id))
    textareaRef.current?.focus()
  }

  // "/" at the very start opens the menu; the text after it filters it.
  const slashQuery = value.startsWith("/") && !WHITESPACE.test(value) ? value.slice(1).toLowerCase() : null
  const slashMatches = slashQuery === null ? [] : matchCommands(commands, slashQuery)
  // The command the message starts with, once written out ("/deposit …").
  const command = commandOf(commands, value)
  const commandLabel = command?.label ?? null
  React.useEffect(() => onCommandChange?.(commandLabel), [commandLabel, onCommandChange])
  // Its first argument being typed, caret at the end: its options' menu.
  const optionAt = command && caret === value.length ? optionLevel(command, value) : null
  const optionQuery = optionAt ? optionAt.query : null
  const optionMatches = optionAt ? matchOptions(optionAt.options, optionAt.query) : []
  const choosingOption = slashMatches.length === 0 && optionMatches.length > 0
  // "@" starting a word, up to the caret, opens the mentions; what follows filters them.
  const mention = slashMatches.length === 0 && !choosingOption && mentions.length > 0 ? /(^|\s)@([^\s@]*)$/.exec(value.slice(0, caret)) : null
  const mentionQuery = mention ? mention[2].toLowerCase() : null
  const mentionMatches = mentionQuery === null ? [] : matchMentions(mentions, mentionQuery)
  const mentioning = mentionMatches.length > 0
  const matches = mentioning ? mentionMatches : choosingOption ? optionMatches : slashMatches
  const menuOpen = matches.length > 0 && !menuDismissed
  const activeIndex = Math.min(menuIndex, matches.length - 1)

  /** Writes "@Name " in place of the "@…" being typed, caret after it. */
  const pickMention = (picked: PromptCommand) => {
    if (!mention) return
    const start = caret - mention[2].length - 1
    const inserted = `@${picked.label} `
    const next = value.slice(0, start) + inserted + value.slice(caret).replace(/^ /, "")
    const at = start + inserted.length
    setValue(next)
    setCaret(at)
    setMenuIndex(0)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      el?.focus()
      el?.setSelectionRange(at, at)
      adjustHeight()
    })
  }

  const pick = (picked: PromptCommand) => {
    if (mentioning) pickMention(picked)
    else if (choosingOption && optionAt) {
      // An option done here ("/strategies momentum-rotation"): nothing is written.
      if (picked.run) {
        picked.run()
        write("")
      } else write(`${optionAt.prefix}${picked.label} `)
    }
    else if (picked.run) {
      picked.run()
      write("")
    } else write(`/${picked.label} `)
  }

  /** Puts the whole message in the box, caret at its end. */
  const write = (next: string) => {
    setValue(next)
    setCaret(next.length)
    setMenuIndex(0)
    setMenuDismissed(false)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      el?.focus()
      el?.setSelectionRange(next.length, next.length)
      adjustHeight(next === "")
    })
  }

  // A dropped screenshot with no text is still a message.
  const canSend = !disabled && !responding && (value.trim().length > 0 || attachments.length > 0)

  const submit = async () => {
    if (!canSend) return
    const controller = new AbortController()
    abortRef.current = controller
    const text = value.trim()
    const sentCommand = commandOf(commands, text)
    // A command of the app's own ("/orders"), or its option ("/strategies trend-gap"), does its thing here; nothing is sent.
    const typedOption = sentCommand?.options?.find(
      (o) => o.run && text.slice(sentCommand.label.length + 1).trim().toLowerCase() === o.label.toLowerCase(),
    )
    const runs = typedOption?.run ?? sentCommand?.run
    if (runs && attachments.length === 0) {
      runs()
      write("")
      return
    }
    const files = attachments.map((a) => a.file)
    lastSentRef.current = text
    setValue("")
    setAttachments([])
    adjustHeight(true)
    setPending(true)
    try {
      const result = await onSubmit?.(text, modelName, { effort, files, signal: controller.signal, command: sentCommand })
      // Not sent: the text comes back, unless something new was typed.
      if (result === false) {
        setValue((current) => current || text)
        requestAnimationFrame(() => adjustHeight())
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setPending(false)
      }
    }
  }

  const stop = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setPending(false)
    onStop?.()
    textareaRef.current?.focus()
  }

  const handleMenuKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step) {
      e.preventDefault()
      setMenuIndex((activeIndex + step + matches.length) % matches.length)
      return true
    }
    // Enter picks the highlighted one, typed to or not ("/balance " → "/balance base ").
    // Esc closes the menu, to send the command without one.
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault()
      pick(matches[activeIndex])
      return true
    }
    if (e.key === "Escape") {
      e.preventDefault()
      setMenuDismissed(true)
      return true
    }
    return false
  }

  // ↑ in an empty prompt brings the last message back to edit.
  const recallLast = () => {
    setValue(lastSentRef.current)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      adjustHeight()
      el?.setSelectionRange(el.value.length, el.value.length)
    })
  }

  const handleEmptyKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "ArrowUp" && lastSentRef.current) {
      e.preventDefault()
      recallLast()
      return true
    }
    return false
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter during IME composition confirms the candidate; it must not submit.
    if (e.nativeEvent.isComposing) return
    if (menuOpen && handleMenuKey(e)) return
    if (value === "" && handleEmptyKey(e)) return
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      void submit()
    } else if (e.key === "Escape" && responding && !stopping) {
      e.preventDefault()
      stop()
    }
  }

  const hasFiles = (e: React.DragEvent) => Boolean(onAttach) && Array.from(e.dataTransfer.types).includes("Files")
  const efforts = effortsOf(currentModel)
  const hasTray = attachments.length > 0
  // Drawn in colour behind the box: the "/command" written out, and mentions.
  const highlighting = pattern !== null || commands.length > 0
  const commandLength = command ? command.label.length + 1 : 0
  const ghost = command ? ghostOf(command, value) : ""

  return (
    <div data-ai-prompt className={cn("w-full", className)}>
      <div className="rounded-[22px] bg-foreground/[0.04] p-1">
        {headerText && promotedModel && (
          <PromoHeader
            action={headerAction}
            canSwitch={models.some((m) => m.name === promotedModel)}
            inUse={modelName === promotedModel}
            model={promotedModel}
            onAction={() => {
              const promoted = models.find((m) => m.name === promotedModel)
              if (promoted) pickModel(promoted)
              textareaRef.current?.focus()
            }}
            text={headerText}
          />
        )}
        <div
          className={cn(
            "relative flex flex-col rounded-[18px] bg-card ring-1 ring-foreground/[0.08]",
            "shadow-[0_1px_2px_rgb(0_0_0/0.04),0_6px_20px_-10px_rgb(0_0_0/0.12)]",
            "transition-shadow duration-150 has-[textarea:focus-visible]:ring-foreground/20",
            isDragging && "ring-primary/60",
          )}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragging(false)
          }}
          onDragOver={(e) => {
            if (hasFiles(e)) {
              e.preventDefault()
              setIsDragging(true)
            }
          }}
          onDrop={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            setIsDragging(false)
            addFiles(e.dataTransfer.files)
          }}
        >
          {hasTray && (
            <ul aria-label="Attachments" className="flex flex-wrap gap-2 px-3 pt-3">
              {attachments.map((attachment) => (
                <AttachmentChip attachment={attachment} key={attachment.id} onRemove={() => removeAttachment(attachment.id)} />
              ))}
            </ul>
          )}
          <label className="sr-only" htmlFor={textareaId}>
            {label}
          </label>
          {menuOpen && mentioning && (
            <MentionMenu
              activeIndex={activeIndex}
              id={menuId}
              onHover={setMenuIndex}
              onSelect={pick}
              people={matches}
              query={mentionQuery ?? ""}
            />
          )}
          {menuOpen && !mentioning && (
            <CommandMenu
              activeIndex={activeIndex}
              commands={matches}
              id={menuId}
              label={choosingOption && command ? `${command.label} options` : "Commands"}
              onHover={setMenuIndex}
              onSelect={pick}
              prefix={choosingOption ? "" : "/"}
              query={choosingOption ? optionQuery : slashQuery}
            />
          )}
          <div className="relative">
            {highlighting && (
              <PromptHighlights
                className={cn("text-g-1", TEXT_BOX)}
                commandLength={commandLength}
                ghost={ghost}
                pattern={pattern}
                ref={highlightsRef}
                value={value}
              />
            )}
            <Textarea
              aria-activedescendant={menuOpen ? `${menuId}-${matches[activeIndex].id}` : undefined}
              aria-autocomplete={commands.length > 0 || mentions.length > 0 ? "list" : undefined}
              aria-controls={menuOpen ? menuId : undefined}
              // Touch screens get 16px so iOS doesn't zoom into the field.
              className={cn(
                "min-h-[56px] w-full resize-none rounded-none border-none bg-transparent text-g-1 caret-primary shadow-none placeholder:text-g-3 focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent",
                TEXT_BOX,
                // The highlights behind draw the text; the box keeps the caret and selection.
                highlighting && "text-transparent [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
              )}
              disabled={disabled}
              id={textareaId}
              maxLength={maxLength}
              onBlur={() => setMenuDismissed(true)}
              onChange={(e) => {
                setValue(e.target.value)
                setCaret(e.target.selectionStart)
                setMenuDismissed(false)
                setMenuIndex(0)
                adjustHeight()
              }}
              onFocus={() => setMenuDismissed(false)}
              onKeyDown={handleKeyDown}
              onScroll={(e) => {
                if (highlightsRef.current) highlightsRef.current.scrollTop = e.currentTarget.scrollTop
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onPaste={(e) => {
                if (onAttach && e.clipboardData.files.length > 0) {
                  e.preventDefault()
                  addFiles(e.clipboardData.files)
                }
              }}
              placeholder={responding ? (stopRequested ? "Stopping…" : "Replying… Esc to stop, or keep typing") : placeholder}
              ref={textareaRef}
              value={value}
            />
          </div>

          <div className="flex items-center gap-1 px-2.5 pt-1 pb-2.5">
            {onAttach && (
              <label
                className={cn(
                  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full ring-1 ring-foreground/10",
                  "text-g-2 transition-colors duration-150 hover:bg-foreground/5 hover:text-g-1",
                  "has-focus-visible:ring-2 has-focus-visible:ring-primary/60",
                )}
                title="Attach files, or drop or paste them"
              >
                <input
                  aria-label="Attach files"
                  className="sr-only"
                  disabled={disabled}
                  multiple
                  onChange={(e) => {
                    if (e.target.files?.length) addFiles(e.target.files)
                    // Cleared so picking the same file again still fires.
                    e.target.value = ""
                  }}
                  type="file"
                />
                <Plus aria-hidden="true" className="size-4" />
              </label>
            )}
            {toolbar ?? (modelName && <ModelMenu models={models} onSelect={pickModel} selected={modelName} />)}
            {efforts.length > 0 && effort && <EffortMenu efforts={efforts} onChange={setEffort} value={effort} />}
            <div className="flex-1" />
            {responding && stopRequested && <StoppingNote />}
            <SendButton
              canSend={canSend}
              onSend={() => void submit()}
              onStop={stop}
              responding={responding}
              stopping={stopping || stopRequested}
              stopRequested={stopRequested}
            />
          </div>

          {/* Shown while files are dragged over the prompt. */}
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-0 flex items-center justify-center rounded-[18px] border border-dashed border-primary/50 bg-card/85 text-xs text-primary transition-opacity duration-150",
              isDragging ? "opacity-100" : "opacity-0",
            )}
          >
            Drop files to attach
          </div>
        </div>
      </div>
    </div>
  )
}

export default AIPrompt
