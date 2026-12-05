import { useCallback, useEffect, useRef } from "react"

/**
 * A textarea that grows with its text, between `minHeight` and `maxHeight`
 * (px). Call `adjustHeight()` after the value changes, `adjustHeight(true)`
 * to snap back to the minimum (e.g. after sending).
 * From Kokonut UI's ai-prompt (MIT).
 */
export function useAutoResizeTextarea({ minHeight, maxHeight }: { minHeight: number; maxHeight?: number }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const adjustHeight = useCallback(
    (reset?: boolean) => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.style.height = `${minHeight}px`
      if (reset) return
      // Shrunk first, so scrollHeight is the content's height.
      textarea.style.height = `${Math.max(minHeight, Math.min(textarea.scrollHeight, maxHeight ?? Number.POSITIVE_INFINITY))}px`
    },
    [minHeight, maxHeight],
  )

  useEffect(() => {
    if (textareaRef.current) textareaRef.current.style.height = `${minHeight}px`
  }, [minHeight])

  useEffect(() => {
    const onResize = () => adjustHeight()
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [adjustHeight])

  return { textareaRef, adjustHeight }
}
