import { useEffect, useRef } from "react"

/** True when the event target is somewhere the user is typing (so single-key shortcuts must not fire). */
export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.closest(".cm-editor") !== null
}

export interface Hotkeys {
  onPalette: () => void
  onHelp: () => void
  /** `g` then one of s d q l c. */
  onGo: (key: string) => void
  onFocusFilter: () => void
}

const GO_KEYS = new Set(["s", "d", "q", "l", "c"])
const CHORD_MS = 1000

/** Global shortcuts (§6.2.6): ⌘K / Ctrl+K, `/`, `?`, and `g` chords. */
export function useHotkeys(handlers: Hotkeys): void {
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })

  useEffect(() => {
    let pendingG = 0
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        ref.current.onPalette()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (isTypingTarget(e.target)) return

      if (pendingG && Date.now() - pendingG < CHORD_MS && GO_KEYS.has(e.key)) {
        pendingG = 0
        e.preventDefault()
        ref.current.onGo(e.key)
        return
      }
      pendingG = 0
      if (e.key === "g") pendingG = Date.now()
      else if (e.key === "/") {
        e.preventDefault()
        ref.current.onFocusFilter()
      } else if (e.key === "?") {
        e.preventDefault()
        ref.current.onHelp()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}
