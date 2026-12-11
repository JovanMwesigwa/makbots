"use client"

/**
 * Ported from Kokonut UI's AI Memory (MIT, https://kokonutui.com): only its
 * memory side (the chat is the app's own), no motion (the app's presets and
 * CSS), the app's tokens, and no demo: it's driven by an agent's saved
 * memory. Notes are grouped, edited in place and forgotten with an Undo;
 * ones that just arrived are tinted for a moment.
 *
 *   <AIMemory
 *     notes={[{ id: "3", text: "Ana prefers mornings", group: "" }]}
 *     fresh={new Set(["3"])}
 *     onEdit={(note, text) => …}
 *     onForget={(note) => …}
 *   />
 */

import * as React from "react"
import { BrainIcon, CheckIcon, PencilIcon, Trash2Icon, XIcon } from "lucide-react"

import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export interface AIMemoryNote {
  id: string
  text: string
  /** The group it's listed under ("" for none). */
  group: string
}

export interface AIMemoryProps {
  title?: string
  notes: AIMemoryNote[]
  /** Ids of notes that just arrived: tinted, with a check. */
  fresh?: Set<string>
  /** Left out, the notes are read-only. */
  onEdit?: (note: AIMemoryNote, text: string) => void
  onForget?: (note: AIMemoryNote) => void
  /** The last note forgotten, while it can still come back. */
  forgotten?: string | null
  onUndo?: () => void
  /** Saving a change: the buttons wait. */
  busy?: boolean
  /** Shown under the notes, e.g. who can change them. */
  footnote?: React.ReactNode
  onClose?: () => void
  className?: string
}

const ICON =
  "flex size-6 shrink-0 items-center justify-center rounded-full text-g-4 outline-hidden transition-colors duration-100 hover:bg-foreground/[0.06] hover:text-g-1 focus-visible:bg-foreground/[0.06] focus-visible:text-g-1 active:bg-foreground/10 disabled:pointer-events-none disabled:opacity-40"

export function AIMemory({
  title = "Memory",
  notes,
  fresh,
  onEdit,
  onForget,
  forgotten,
  onUndo,
  busy = false,
  footnote,
  onClose,
  className,
}: AIMemoryProps) {
  const fade = useAnimation("fade")
  const groups = [...new Set(notes.map((n) => n.group))]

  return (
    <section aria-label={title} className={cn("flex h-full min-h-0 flex-col", className)}>
      <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-border px-4">
        <BrainIcon aria-hidden="true" className="size-4 shrink-0 text-g-3" />
        <h2 className="t-body-strong text-g-1">{title}</h2>
        <span className="t-meta text-g-4 tabular-nums">{notes.length}</span>
        {onClose && (
          <button type="button" aria-label={`Hide ${title.toLowerCase()}`} className={cn(ICON, "ml-auto size-8")} onClick={onClose}>
            <XIcon className="size-4" />
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-2 py-3 [scrollbar-width:thin]">
        {notes.length === 0 ? (
          <p className="px-2 py-1 t-body text-g-3">
            Nothing remembered yet. When the agent learns something worth keeping, it asks to save it here.
          </p>
        ) : (
          groups.map((group) => (
            <div key={group || "notes"}>
              {group && <p className="px-2 pb-1 text-[11px] text-g-4">{group}</p>}
              <ul>
                {notes
                  .filter((n) => n.group === group)
                  .map((note) => (
                    <MemoryRow
                      key={note.id}
                      note={note}
                      fresh={!!fresh?.has(note.id)}
                      busy={busy}
                      onEdit={onEdit && ((text) => onEdit(note, text))}
                      onForget={onForget && (() => onForget(note))}
                    />
                  ))}
              </ul>
            </div>
          ))
        )}
        {footnote && <p className="px-2 t-meta text-g-4">{footnote}</p>}
      </div>

      <div aria-live="polite" className="h-12 shrink-0 px-2 pb-2">
        {forgotten && (
          <div
            {...fade}
            className="flex h-9 items-center gap-2 rounded-full bg-foreground pr-1 pl-3.5 text-[12px] text-background"
          >
            <span className="min-w-0 flex-1 truncate">Forgot “{forgotten}”</span>
            {onUndo && (
              <button
                type="button"
                className="h-7 shrink-0 rounded-full px-2.5 font-medium transition-colors duration-100 hover:bg-background/15 active:bg-background/25 disabled:opacity-40"
                disabled={busy}
                onClick={onUndo}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function MemoryRow({
  note,
  fresh,
  busy,
  onEdit,
  onForget,
}: {
  note: AIMemoryNote
  fresh: boolean
  busy: boolean
  onEdit?: (text: string) => void
  onForget?: () => void
}) {
  const rise = useAnimation("rise")
  const [editing, setEditing] = React.useState(false)
  const [value, setValue] = React.useState(note.text)
  const inputRef = React.useRef<HTMLTextAreaElement>(null)
  const editRef = React.useRef<HTMLButtonElement>(null)
  const refocus = React.useRef(false)

  // Enter or Escape closes the field; Edit takes focus back once it returns.
  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    } else if (refocus.current) {
      refocus.current = false
      editRef.current?.focus()
    }
  }, [editing])

  const save = () => {
    const text = value.replace(/\s+/g, " ").trim()
    if (text && text !== note.text) onEdit?.(text)
    else setValue(note.text)
    setEditing(false)
  }

  return (
    <li {...rise}>
      <div
        className={cn(
          "group/mem flex min-h-8 items-center gap-1 rounded-(--g-r-xl) py-1 pr-1 pl-2 transition-colors duration-700",
          fresh && "bg-primary/10 duration-200",
        )}
      >
        {editing ? (
          <textarea
            ref={inputRef}
            aria-label="Edit note"
            rows={1}
            maxLength={500}
            value={value}
            className="min-h-6 min-w-0 flex-1 resize-none rounded-(--g-r-2xs) bg-background px-1.5 py-0.5 text-[12.5px] leading-snug text-g-1 outline-hidden ring-1 ring-border field-sizing-content"
            onChange={(e) => setValue(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === "Enter") {
                e.preventDefault()
                refocus.current = true
                save()
              } else if (e.key === "Escape") {
                e.preventDefault()
                refocus.current = true
                setValue(note.text)
                setEditing(false)
              }
            }}
          />
        ) : (
          <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-g-2">{note.text}</p>
        )}
        {fresh && !editing && <CheckIcon aria-label="Just saved" className="size-3.5 shrink-0 text-primary" />}
        {!editing && (onEdit || onForget) && (
          <div className="flex shrink-0 opacity-100 transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/mem:opacity-100 [@media(hover:hover)]:group-hover/mem:opacity-100">
            {onEdit && (
              <button
                ref={editRef}
                type="button"
                aria-label={`Edit “${note.text}”`}
                className={ICON}
                disabled={busy}
                onClick={() => {
                  setValue(note.text)
                  setEditing(true)
                }}
              >
                <PencilIcon className="size-3" />
              </button>
            )}
            {onForget && (
              <button type="button" aria-label={`Forget “${note.text}”`} className={ICON} disabled={busy} onClick={onForget}>
                <Trash2Icon className="size-3" />
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
